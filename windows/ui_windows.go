// Native x64 Win32 UI. All window state belongs to the locked UI thread.
package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	user                                                 = syscall.NewLazyDLL("user32.dll")
	gdi                                                  = syscall.NewLazyDLL("gdi32.dll")
	shell                                                = syscall.NewLazyDLL("shell32.dll")
	sendProc                                             = user.NewProc("SendMessageW")
	setText                                              = user.NewProc("SetWindowTextW")
	win, instance, normal, bold, number, background      uintptr
	views                                                = map[int]uintptr{}
	scale                                                = 1.0
	prefs                                                Settings
	report                                               Report
	statePath, drive                                     string
	page                                                 int
	working, mini, confirming, modalOpen, started, smoke bool
	targets                                              []File
	finished                                             = make(chan result, 1)
)

type result struct {
	data    Report
	summary string
}
type windowClass struct {
	Style                              uint32
	Callback                           uintptr
	Extra, WindowExtra                 int32
	Instance, Icon, Cursor, Background uintptr
	Menu, Class                        *uint16
}
type message struct {
	Window  uintptr
	ID      uint32
	W, L    uintptr
	Time    uint32
	X, Y    int32
	Private uint32
}

func call(name string, a ...uintptr) uintptr { r, _, _ := user.NewProc(name).Call(a...); return r }
func msg(h, m, w, l uintptr) uintptr         { r, _, _ := sendProc.Call(h, m, w, l); return r }
func set(id int, s string)                   { setText.Call(views[id], ptr(wide(s))) }
func visible(id int, v bool) {
	var c uintptr
	if v {
		c = 5
	}
	call("ShowWindow", views[id], c)
}
func enable(id int, v bool) {
	var n uintptr
	if v {
		n = 1
	}
	call("EnableWindow", views[id], n)
}
func px(x int) uintptr { return uintptr(int(float64(x) * scale)) }
func font(h, weight int) uintptr {
	r, _, _ := gdi.NewProc("CreateFontW").Call(px(-h), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, ptr(wide("Microsoft YaHei UI")))
	return r
}
func control(id int, kind, text string, style uintptr, x, y, w, h int, f uintptr) {
	handle := call("CreateWindowExW", 0, ptr(wide(kind)), ptr(wide(text)), 0x50000000|style, px(x), px(y), px(w), px(h), win, uintptr(id), instance, 0)
	if handle == 0 {
		panic("控件创建失败 " + kind)
	}
	views[id] = handle
	msg(handle, 0x30, f, 1)
}
func label(id int, text string, x, y, w, h int, f uintptr) {
	control(id, "STATIC", text, 0x80, x, y, w, h, f)
}
func btn(id int, text string, x, y, w int) { control(id, "BUTTON", text, 0x10000, x, y, w, 34, normal) }
func dialog(title, text string, ask bool) bool {
	modalOpen = true
	defer func() { modalOpen = false }()
	flags := uintptr(0x40)
	if ask {
		flags = 0x134
	} // Yes/No, default No
	return call("MessageBoxW", win, ptr(wide(text)), ptr(wide(title)), flags) == 6
}
func save() bool {
	if smoke {
		return true
	}
	b, err := json.MarshalIndent(prefs, "", "  ")
	if err == nil {
		err = os.MkdirAll(filepath.Dir(statePath), 0700)
	}
	if err == nil {
		f, e := os.CreateTemp(filepath.Dir(statePath), "settings-*.tmp")
		err = e
		if err == nil {
			_, err = f.Write(b)
			if e = f.Close(); err == nil {
				err = e
			}
			if err == nil {
				err = os.Rename(f.Name(), statePath)
			}
			if err != nil {
				os.Remove(f.Name())
			}
		}
	}
	if err != nil {
		prefs.Daily = false
		dialog("设置没有保存", "请检查本机应用数据目录的写入权限。本次运行已暂停自动清理。", false)
	}
	return err == nil
}
func settings() (bool, error) {
	prefs = defaults()
	home, e := os.UserHomeDir()
	if e != nil {
		return false, e
	}
	drive = filepath.VolumeName(home) + "\\"
	statePath = filepath.Join(os.Getenv("LocalAppData"), "WendyClearSpace", "settings.json")
	if !fixed(statePath) {
		return false, fmt.Errorf("无法定位本机应用数据目录")
	}
	if smoke {
		return false, nil
	}
	b, e := os.ReadFile(statePath)
	if os.IsNotExist(e) {
		for _, n := range []string{"Projects", "Code", "Developer", "Desktop", "Documents/Projects", "Documents/Codex", "Documents/ChatGPT", ".codex/worktrees"} {
			path := filepath.Join(home, n)
			if localDir(path) {
				prefs.Roots = append(prefs.Roots, path)
			}
		}
		return true, nil
	}
	if e != nil || json.Unmarshal(b, &prefs) != nil || prefs.Warn <= 0 || prefs.Modes == nil || prefs.Kept == nil {
		return false, fmt.Errorf("无法核对本地设置，已停止运行。请检查 %s", statePath)
	}
	return false, nil
}
func meter() {
	available, total, ok := disk(drive)
	if !ok {
		set(2, "磁盘暂不可用")
		set(3, "请选择其他磁盘")
		return
	}
	free := float64(available) / 1e9
	caption := fmt.Sprintf("高于预警线 %.2f GB", free-prefs.Warn)
	if free < prefs.Warn {
		caption = fmt.Sprintf("低于预警线 %.2f GB", prefs.Warn-free)
	}
	set(2, drive[:2]+"   "+gb(available)+" 可用")
	set(3, fmt.Sprintf("已用 %.1f%%  ·  共 %s  ·  %s", 100*(1-float64(available)/float64(total)), gb(total), caption))
}
func historyLine(line string) {
	prefs.History = append([]string{time.Now().Format("2006-01-02 15:04") + "    " + line}, prefs.History...)
	if len(prefs.History) > 90 {
		prefs.History = prefs.History[:90]
	}
	save()
}
func start(auto bool, manual []File) {
	if working || smoke {
		return
	}
	working = true
	confirming = false
	for i := range views {
		if i >= 10 {
			enable(i, false)
		}
	}
	set(4, "正在本机核对文件和项目规则…")
	for i := 50; i < 54; i++ {
		msg(views[i], 0x184, 0, 0)
	}
	cfg := prefs
	vol := drive
	go func() {
		var files []File
		if auto {
			for _, f := range scan(cfg, time.Now()).Files {
				if cfg.permits(f, true) {
					files = append(files, f)
				}
			}
		} else {
			files = manual
		}
		line := ""
		if len(files) > 0 {
			before, _, a := disk(vol)
			count := clean(cfg, files, auto)
			after, _, b := disk(vol)
			line = fmt.Sprintf("清理 %d 个，跳过 %d 个", count, len(files)-count)
			if a && b {
				line += fmt.Sprintf("    %s 可用空间变化 %+.2f GB", vol[:2], (float64(after)-float64(before))/1e9)
			}
		} else if auto {
			line = "每日检查完成，没有符合条件的文件"
		}
		finished <- result{scan(cfg, time.Now()), line}
		call("PostMessageW", win, 0x8001, 0, 0)
	}()
}
func addLine(id int, text string) {
	h := views[id]
	msg(h, 0x180, 0, ptr(wide(text)))
}
func showPage(n int) {
	page = n
	for i := 50; i < 54; i++ {
		visible(i, !confirming && i == 50+n)
	}
	visible(54, confirming)
	for i := 60; i <= 69; i++ {
		visible(i, false)
	}
	for _, id := range [][]int{{60, 61, 62}, {63, 64, 65, 66}, {67, 68, 69}, {}}[n] {
		visible(id, true)
	}
	if confirming {
		for i := 10; i <= 16; i++ {
			enable(i, false)
		}
		visible(61, false)
		set(60, "确认永久删除")
		set(62, "取消")
		var sum uint64
		for _, f := range targets {
			sum += f.Stamp.Size
		}
		set(4, fmt.Sprintf("已选 %d 个文件，共 %s。请滚动核对全部路径，确认后将永久删除。", len(targets), size(sum)))
		return
	}
	set(60, "核对已选文件")
	set(62, "取消选择")
	text := []string{"仅列到期文件 · 单击选择或取消，多选后点「核对已选文件」", "先选项目再设规则 · 新项目仅手动 · 大小仅统计匹配的产物", "选择目录后可移出扫描范围，磁盘上的文件会保留", "最近 90 次清理 · 可用空间变化也会受到其他程序影响"}[n]
	if n == 0 && len(report.Files) == 0 {
		text = "当前没有到期文件。可在「扫描目录」添加开发文件夹。"
	}
	if report.NoGit && n < 2 {
		text = "未检测到标准安装的 Git for Windows，项目仅展示。Go 缓存可独立检查。"
	}
	set(4, text)
}
func render() {
	for i := 50; i < 54; i++ {
		msg(views[i], 0x184, 0, 0)
	}
	var total uint64
	for _, f := range report.Files {
		total += f.Stamp.Size
		addLine(50, fmt.Sprintf("  %s   ·   %d 天   ·   %s   ·   %s     %s", f.Rule.Name, f.Rule.Days, size(f.Stamp.Size), f.Project, f.Path))
	}
	for _, g := range report.Projects {
		mode := map[string]string{"protect": "全部保护", "manual": "仅手动", "auto": "允许自动"}[prefs.mode(g.Key)]
		addLine(51, fmt.Sprintf("  %s     %s  ·  %d 个到期  ·  %s     %s", mode, g.Name, g.Count, size(g.Bytes), strings.Join(g.Paths, "    ")))
	}
	for _, p := range prefs.Roots {
		addLine(52, "  "+p)
	}
	for _, s := range prefs.History {
		addLine(53, "  "+s)
	}
	set(5, fmt.Sprintf("%d 个项目或缓存组   /   到期 %d 个，%s   /   无法核实 %d 项", len(report.Projects), len(report.Files), size(total), report.Skipped))
	set(70, map[bool]string{true: "每日计划 · 开", false: "每日计划 · 关"}[prefs.Daily])
	set(71, map[bool]string{true: "一次性文件 · 开", false: "一次性文件 · 关"}[prefs.Outputs])
	for i := range views {
		if i >= 10 {
			enable(i, true)
		}
	}
	showPage(page)
	for _, id := range []int{70, 71} {
		visible(id, true)
	}
	meter()
}
func selection() []File {
	var out []File
	for i, f := range report.Files {
		if msg(views[50], 0x187, uintptr(i), 0) == 1 {
			out = append(out, f)
		}
	}
	return out
}
func chooseFolder() {
	modalOpen = true
	defer func() { modalOpen = false }()
	var buf [260]uint16
	info := struct {
		Owner, Root     uintptr
		Name, Title     *uint16
		Flags           uint32
		Callback, Param uintptr
		Image           int32
	}{Owner: win, Name: &buf[0], Title: wide("选择本机开发目录或 Git 仓库"), Flags: 0x51}
	pid, _, _ := shell.NewProc("SHBrowseForFolderW").Call(uintptr(unsafe.Pointer(&info)))
	if pid == 0 {
		return
	}
	defer syscall.NewLazyDLL("ole32.dll").NewProc("CoTaskMemFree").Call(pid)
	ok, _, _ := shell.NewProc("SHGetPathFromIDListW").Call(pid, uintptr(unsafe.Pointer(&buf[0])))
	if ok == 0 {
		return
	}
	p := filepath.Clean(syscall.UTF16ToString(buf[:]))
	if !localDir(p) || p == filepath.Dir(p) || strings.EqualFold(p, filepath.Clean(os.Getenv("USERPROFILE"))) {
		dialog("无法添加", "请选择具体的本机开发目录。系统、云端、链接和磁盘根目录会跳过。", false)
		return
	}
	for _, r := range prefs.Roots {
		if strings.EqualFold(p, r) {
			return
		}
	}
	prefs.Roots = append(prefs.Roots, p)
	save()
	page = 1
	start(false, nil)
}

const guide = "首次启动只扫描，默认不勾选文件，也不开启每日计划。\n\n1   在「扫描目录」添加 Git 仓库或开发目录，向下查找四层。\n2   在「项目规则」按项目选择手动、保护或允许自动。\n3   在「到期文件」点选文件，核对全部路径，再确认永久删除。\n\n只检查 Git 忽略且未跟踪的指定输出，以及用户 Go 缓存。日报图超过 3 天，其他一次性输出超过 7 天，指定缓存超过 10 天。不能确认用途的图片、表格不会仅按年龄清除。\n\n磁盘选择只影响读数，清单覆盖所有已添加目录。预警不会触发清理。每日计划需要保持窗口或小卡片运行。"

func command(id int, notice uintptr) {
	if modalOpen || (working && id >= 10) {
		return
	}
	if confirming && id != 60 && id != 62 {
		return
	}
	switch id {
	case 6:
		mini = !mini
		for i := range views {
			if i != 2 && i != 3 && i != 6 {
				visible(i, !mini)
			}
		}
		if mini {
			set(6, "展开")
			call("SetWindowPos", win, ^uintptr(0), 0, 0, px(520), px(144), 2)
		} else {
			set(6, "小卡片")
			call("SetWindowPos", win, ^uintptr(1), 0, 0, px(936), px(664), 2)
			showPage(page)
		}
	case 10, 11, 12, 13:
		showPage(id - 10)
	case 14:
		start(false, nil)
	case 15:
		var b [32]uint16
		call("GetWindowTextW", views[16], uintptr(unsafe.Pointer(&b[0])), 32)
		raw := strings.TrimSpace(syscall.UTF16ToString(b[:]))
		x, e := strconv.ParseFloat(raw, 64)
		if e != nil || math.IsNaN(x) || math.IsInf(x, 0) || x < 0.01 || x > 1000000 || math.Abs(x*100-math.Round(x*100)) > 1e-6 {
			dialog("预警值", "请输入正数，最多两位小数，单位 GB。", false)
			return
		}
		prefs.Warn = x
		save()
		meter()
	case 17:
		dialog("空间管家使用指南", guide, false)
	case 18:
		if notice == 1 {
			i := msg(views[18], 0x147, 0, 0)
			var b [8]uint16
			msg(views[18], 0x148, i, uintptr(unsafe.Pointer(&b[0])))
			if p := syscall.UTF16ToString(b[:]); fixed(p) {
				drive = p
				meter()
			}
		}
	case 60:
		if confirming {
			if dialog("确认永久删除？", fmt.Sprintf("永久删除刚才清单中的 %d 个文件，不经过回收站。文件已变化、占用或无法复核时会跳过。", len(targets)), true) {
				start(false, targets)
				targets = nil
			}
			return
		}
		if int(msg(views[50], 0x18b, 0, 0)) != len(report.Files) {
			dialog("无法核对", "列表不完整，请重新扫描。", false)
			return
		}
		targets = selection()
		if len(targets) == 0 {
			dialog("还未选择", "请先点击要清理的文件。", false)
			return
		}
		msg(views[54], 0x184, 0, 0)
		for _, f := range targets {
			addLine(54, "  "+f.Path)
		}
		if int(msg(views[54], 0x18b, 0, 0)) != len(targets) {
			targets = nil
			dialog("无法核对", "路径未能全部显示，本次清理已取消。", false)
			return
		}
		confirming = true
		enable(70, false)
		enable(71, false)
		showPage(0)
	case 61:
		files := selection()
		if len(files) == 0 {
			dialog("长期保留", "请先选择文件。", false)
			return
		}
		if dialog("长期保留", fmt.Sprintf("今后跳过这 %d 个路径？可在「扫描目录」恢复识别。", len(files)), true) {
			for _, f := range files {
				prefs.Kept[key(f.Path)] = true
			}
			save()
			start(false, nil)
		}
	case 62:
		confirming = false
		targets = nil
		render()
	case 63, 64, 65:
		i := int(msg(views[51], 0x188, 0, 0))
		if i < 0 || i >= len(report.Projects) {
			dialog("项目规则", "请先选择一行项目。", false)
			return
		}
		g := report.Projects[i]
		if id == 65 && !dialog("允许此项目自动清理？", strings.Join(g.Paths, "\n")+"\n每日计划开启后会永久删除到期缓存。若同时开启一次性文件，还包括日报图和其他符合条件的输出。", true) {
			return
		}
		prefs.Modes[g.Key] = []string{"protect", "manual", "auto"}[id-63]
		save()
		start(false, nil)
	case 66:
		i := int(msg(views[51], 0x188, 0, 0))
		if i >= 0 && i < len(report.Projects) {
			dialog("项目目录", strings.Join(report.Projects[i].Paths, "\n"), false)
		}
	case 67:
		chooseFolder()
	case 68:
		i := int(msg(views[52], 0x188, 0, 0))
		if i >= 0 && i < len(prefs.Roots) {
			prefs.Roots = append(prefs.Roots[:i], prefs.Roots[i+1:]...)
			save()
			start(false, nil)
		}
	case 69:
		if dialog("恢复识别", fmt.Sprintf("取消全部 %d 条长期保留标记？到期文件将重新按规则处理。", len(prefs.Kept)), true) {
			prefs.Kept = map[string]bool{}
			save()
			start(false, nil)
		}
	case 70:
		if prefs.Daily || dialog("开启每日计划？", "从明天起，应用运行期间每天 10:30 或之后首次运行时，自动永久删除允许自动的项目中闲置超过 10 天的指定缓存。一次性文件另有开关，执行时不会再次询问。", true) {
			prefs.Daily = !prefs.Daily
			prefs.Last = time.Now().Format("2006-01-02")
			save()
			render()
		}
	case 71:
		if prefs.Outputs || dialog("一次性文件也加入每日计划？", "仅允许自动的项目生效。日报图片超过 3 天、其他明确的一次性文件超过 7 天将被永久删除。此设置不会开启每日计划。", true) {
			prefs.Outputs = !prefs.Outputs
			save()
			render()
		}
	}
}
func layout() {
	normal = font(16, 400)
	bold = font(17, 600)
	number = font(29, 700)
	label(2, "", 22, 12, 340, 40, number)
	label(3, "", 22, 57, 465, 28, normal)
	btn(6, "小卡片", 366, 14, 104)
	control(18, "COMBOBOX", "", 0x10003, 516, 18, 91, 340, normal)
	for letter := 'A'; letter <= 'Z'; letter++ {
		volume := string(letter) + ":\\"
		if fixed(volume) {
			i := msg(views[18], 0x143, 0, ptr(wide(volume)))
			if strings.EqualFold(volume, drive) {
				msg(views[18], 0x14e, i, 0)
			}
		}
	}
	control(16, "EDIT", strconv.FormatFloat(prefs.Warn, 'f', -1, 64), 0x810080, 626, 18, 92, 32, normal)
	msg(views[16], 0xc5, 14, 0)
	btn(15, "设置预警值 (GB)", 730, 16, 168)
	label(1, "WENDY   /   CLEARSPACE     +     WINDOWS", 518, 60, 390, 24, normal)
	for i, t := range []string{"到期文件", "项目规则", "扫描目录", "清理记录"} {
		btn(10+i, t, 22+i*142, 106, 132)
	}
	btn(17, "使用指南", 614, 106, 132)
	btn(14, "重新扫描", 756, 106, 142)
	label(5, "", 22, 159, 874, 26, bold)
	label(4, "", 22, 191, 874, 25, normal)
	for i := 50; i <= 53; i++ {
		style := uintptr(0xb10181)
		if i == 50 {
			style |= 8
		}
		control(i, "LISTBOX", "", style, 22, 224, 876, 274, normal)
		msg(views[i], 0x194, px(4000), 0)
	}
	// LBS_NOSEL keeps the confirmation list read-only but scrollable.
	control(54, "LISTBOX", "", 0xb14181, 22, 224, 876, 274, normal)
	msg(views[54], 0x194, px(4000), 0)
	btn(60, "核对已选文件", 22, 512, 165)
	btn(61, "长期保留", 199, 512, 147)
	btn(62, "取消选择", 358, 512, 147)
	for i, t := range []string{"全部保护", "仅手动", "允许自动", "查看目录"} {
		btn(63+i, t, 22+i*147, 512, 137)
	}
	btn(67, "添加开发目录", 22, 512, 175)
	btn(68, "移出扫描范围", 209, 512, 175)
	btn(69, "恢复保留文件识别", 396, 512, 188)
	btn(70, "每日计划 · 关", 22, 568, 170)
	btn(71, "一次性文件 · 关", 204, 568, 184)
	label(7, "每日 10:30  ·  需保持应用运行  ·  预警只提示，不触发删除", 410, 575, 496, 27, normal)
	render()
}
func tick() {
	meter()
	if !smoke && started && !modalOpen && !working && !confirming && len(selection()) == 0 && prefs.due(time.Now()) {
		prefs.Last = time.Now().Format("2006-01-02")
		if save() {
			start(true, nil)
		}
	}
}
func wndProc(h uintptr, m uint32, w, l uintptr) uintptr {
	switch m {
	case 0x111:
		if started {
			command(int(w&65535), w>>16)
		}
		return 0
	case 0x138:
		color := uintptr(0x544434)
		if l == views[2] || l == views[1] {
			color = 0x695900
		}
		if l == views[2] && strings.Contains(getCaption(3), "低于") {
			color = 0x104bad
		}
		gdi.NewProc("SetTextColor").Call(w, color)
		gdi.NewProc("SetBkMode").Call(w, 1)
		return background
	case 0x113:
		tick()
		return 0
	case 0x8001:
		select {
		case r := <-finished:
			report = r.data
			working = false
			if r.summary != "" {
				historyLine(r.summary)
			}
			render()
			if r.summary != "" {
				set(4, r.summary)
			}
		default:
		}
		return 0
	case 0x10:
		if working {
			set(4, "请等待本次检查或清理结束再退出。")
			return 0
		}
		call("DestroyWindow", h)
		return 0
	case 2:
		call("PostQuitMessage", 0)
		return 0
	}
	return call("DefWindowProcW", h, uintptr(m), w, l)
}
func getCaption(id int) string {
	var b [200]uint16
	call("GetWindowTextW", views[id], uintptr(unsafe.Pointer(&b[0])), 200)
	return syscall.UTF16ToString(b[:])
}
func main() {
	runtime.LockOSThread()
	smoke = len(os.Args) == 2 && os.Args[1] == "--smoke-test"
	// A second live window could otherwise replay a schedule with stale settings.
	if !smoke {
		mutex, _, e := kernel.NewProc("CreateMutexW").Call(0, 0, ptr(wide("Local\\WendyClearSpace17")))
		if mutex == 0 || e == syscall.ERROR_ALREADY_EXISTS {
			dialog("Wendy ClearSpace", "请检查是否已打开空间管家。", false)
			return
		}
		defer syscall.CloseHandle(syscall.Handle(mutex))
	}
	call("SetProcessDPIAware")
	dpi := uintptr(96)
	if user.NewProc("GetDpiForSystem").Find() == nil {
		dpi = call("GetDpiForSystem")
	}
	if dpi >= 96 {
		scale = float64(dpi) / 96
	}
	for _, d := range []struct {
		id   int
		size float64
	}{{0, 954}, {1, 728}} {
		scale = math.Min(scale, float64(call("GetSystemMetrics", uintptr(d.id)))/d.size)
	}
	if scale < 0.65 {
		scale = 0.65
	}
	ole := syscall.NewLazyDLL("ole32.dll")
	ole.NewProc("OleInitialize").Call(0)
	defer ole.NewProc("OleUninitialize").Call()
	first, e := settings()
	if e != nil {
		if smoke {
			os.Exit(2)
		}
		dialog("启动失败", e.Error(), false)
		return
	}
	instance, _, _ = kernel.NewProc("GetModuleHandleW").Call(0)
	background, _, _ = gdi.NewProc("CreateSolidBrush").Call(0xf8f8f3)
	cls := windowClass{Callback: syscall.NewCallback(wndProc), Instance: instance, Class: wide("WendyClearSpace17"), Cursor: call("LoadCursorW", 0, 32512), Icon: call("LoadIconW", 0, 32516), Background: background}
	if call("RegisterClassW", uintptr(unsafe.Pointer(&cls))) == 0 {
		panic("注册失败")
	}
	win = call("CreateWindowExW", 0, ptr(cls.Class), ptr(wide("Wendy ClearSpace   ·   空间管家     /     Windows 预览版 1.0.1")), 0x02ca0000, 0x80000000, 0, px(936), px(664), 0, 0, instance, 0)
	if win == 0 {
		panic("创建窗口失败")
	}
	layout()
	started = true
	if smoke {
		if getCaption(2) == "" || len(views) < 20 || prefs.Daily || prefs.Outputs {
			os.Exit(3)
		}
		command(11, 0)
		command(6, 0)
		command(6, 0)
		command(10, 0)
		if mini || page != 0 {
			os.Exit(4)
		}
		for i := 0; i < 50; i++ {
			report.Files = append(report.Files, File{Path: fmt.Sprintf("example-%d.png", i)})
		}
		render()
		msg(views[50], 0x185, 1, ^uintptr(0))
		if len(selection()) != 50 {
			os.Exit(5)
		}
		command(60, 0)
		msg(views[54], 0x197, 24, 0)
		if !confirming || len(targets) != 50 || msg(views[54], 0x18e, 0, 0) == 0 {
			os.Exit(6)
		}
		command(62, 0)
		if confirming || len(targets) != 0 || len(selection()) != 0 {
			os.Exit(7)
		}
		call("DestroyWindow", win)
		return
	}
	call("ShowWindow", win, 5)
	call("UpdateWindow", win)
	start(false, nil)
	if first {
		dialog("欢迎使用 Wendy ClearSpace", guide, false)
	}
	call("SetTimer", win, 1, 60000, 0)
	var m message
	for {
		n := int32(call("GetMessageW", uintptr(unsafe.Pointer(&m)), 0, 0, 0))
		if n <= 0 {
			break
		}
		p := uintptr(unsafe.Pointer(&m))
		if call("IsDialogMessageW", win, p) == 0 {
			call("TranslateMessage", p)
			call("DispatchMessageW", p)
		}
	}
}
