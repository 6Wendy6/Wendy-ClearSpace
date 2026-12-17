package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var clock = time.Now
var kernel = syscall.NewLazyDLL("kernel32.dll")

func wide(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }
func ptr(p *uint16) uintptr { return uintptr(unsafe.Pointer(p)) }
func disk(path string) (free, total uint64, ok bool) {
	r, _, _ := kernel.NewProc("GetDiskFreeSpaceExW").Call(ptr(wide(path)), uintptr(unsafe.Pointer(&free)), uintptr(unsafe.Pointer(&total)), 0)
	return free, total, r != 0 && total > 0
}
func fixed(p string) bool {
	v := filepath.VolumeName(p)
	if len(v) != 2 || v[1] != ':' || !filepath.IsAbs(p) {
		return false
	}
	r, _, _ := kernel.NewProc("GetDriveTypeW").Call(ptr(wide(v + "\\")))
	return r == 3
}
func localDir(p string) bool {
	p = filepath.Clean(p)
	if !fixed(p) || forbidden.MatchString(filepath.ToSlash(p)) || strings.ContainsAny(p[2:], ":\x00\n\r") {
		return false
	}
	for {
		a, e := syscall.GetFileAttributes(wide(p))
		if e != nil || a&0x10 == 0 || a&0x1400 != 0 {
			return false
		}
		q := filepath.Dir(p)
		if p == q {
			return true
		}
		p = q
	}
}
func goCache() string { return filepath.Join(os.Getenv("LocalAppData"), "go-build") }
func cacheDir(p string) bool {
	// AppData is otherwise excluded. Only Windows' current-user Go cache is allowed.
	if !strings.EqualFold(filepath.Clean(p), goCache()) || !fixed(p) {
		return false
	}
	for {
		a, e := syscall.GetFileAttributes(wide(p))
		if e != nil || a&0x10 == 0 || a&0x1400 != 0 {
			return false
		}
		q := filepath.Dir(p)
		if q == p {
			return true
		}
		p = q
	}
}

var unsafeFile = errors.New("文件不满足安全条件")
var finalPath = kernel.NewProc("GetFinalPathNameByHandleW")
var fileInformation = kernel.NewProc("GetFileInformationByHandleEx")
var disposition = kernel.NewProc("SetFileInformationByHandle")

// Capture the file identity and timestamps without reading its contents.
// At deletion time open exclusively and delete via this same verified handle.
func checkFile(path string, expected *File) (Stamp, error) {
	var s Stamp
	if !fixed(path) || filepath.Clean(path) != path || strings.ContainsAny(path[2:], ":\x00\r\n") {
		return s, unsafeFile
	}
	access := uint32(0x80)
	share := uint32(7)
	if expected != nil {
		r, ok := currentRule(*expected)
		if !ok || r != expected.Rule || expected.Path != path {
			return s, unsafeFile
		}
		access |= 0x10000
		share = 0
	}
	h, err := syscall.CreateFile(wide(path), access, share, nil, syscall.OPEN_EXISTING, 0x00200000, 0)
	if err != nil {
		return s, err
	}
	defer syscall.CloseHandle(h)
	var info syscall.ByHandleFileInformation
	if err = syscall.GetFileInformationByHandle(h, &info); err != nil {
		return s, err
	}
	if info.NumberOfLinks != 1 || info.FileAttributes&0x41417 != 0 {
		return s, unsafeFile
	}
	var buf [32768]uint16
	n, _, _ := finalPath.Call(uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)), 0)
	if n == 0 || n >= uintptr(len(buf)) || !strings.EqualFold(syscall.UTF16ToString(buf[:n]), "\\\\?\\"+path) {
		return s, unsafeFile
	}
	var basic struct {
		Creation, Access, Write, Change int64
		Attributes, Padding             uint32
	}
	got, _, _ := fileInformation.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&basic)), unsafe.Sizeof(basic))
	if got == 0 || basic.Change <= 116444736000000000 {
		return s, unsafeFile
	}
	s = Stamp{ID: uint64(info.FileIndexHigh)<<32 | uint64(info.FileIndexLow), Volume: info.VolumeSerialNumber, Size: uint64(info.FileSizeHigh)<<32 | uint64(info.FileSizeLow), Created: info.CreationTime.Nanoseconds(), Write: info.LastWriteTime.Nanoseconds(), Access: info.LastAccessTime.Nanoseconds(), Changed: (basic.Change - 116444736000000000) * 100}
	if expected != nil {
		if s != expected.Stamp || !s.old(expected.Rule.Days, clock()) {
			return s, unsafeFile
		}
		remove := byte(1)
		done, _, e := disposition.Call(uintptr(h), 4, uintptr(unsafe.Pointer(&remove)), 1)
		if done == 0 {
			return s, e
		}
	}
	return s, nil
}
func currentRule(f File) (Rule, bool) {
	rel, err := filepath.Rel(f.Root, f.Path)
	if err != nil || !filepath.IsLocal(rel) {
		return Rule{}, false
	}
	if f.Key == key("cache:go") {
		if !cacheDir(f.Root) {
			return Rule{}, false
		}
		a, e := syscall.GetFileAttributes(wide(filepath.Dir(f.Path)))
		r := goRule(rel)
		return r, e == nil && a&0x1400 == 0 && r.Days > 0
	}
	r := classify(rel)
	if r.Days == 0 || !localDir(filepath.Dir(f.Path)) {
		return Rule{}, false
	}
	for d := filepath.Dir(f.Path); !strings.EqualFold(d, f.Root); d = filepath.Dir(d) {
		if filepath.Dir(d) == d {
			return Rule{}, false
		}
		if _, e := os.Lstat(filepath.Join(d, ".git")); !os.IsNotExist(e) {
			return Rule{}, false
		}
	}
	return r, true
}
func gitPath() string {
	for _, base := range []string{os.Getenv("ProgramFiles"), filepath.Join(os.Getenv("LocalAppData"), "Programs")} {
		p := filepath.Join(base, "Git", "cmd", "git.exe")
		if st, e := os.Stat(p); e == nil && st.Mode().IsRegular() && fixed(p) {
			return p
		}
	}
	return ""
}
func git(dir string, args ...string) (string, bool) {
	exe := gitPath()
	if exe == "" {
		return "", false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, exe, append([]string{"--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-C", dir}, args...)...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	for _, v := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(v), "GIT_") {
			c.Env = append(c.Env, v)
		}
	}
	c.Env = append(c.Env, "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0")
	out, e := c.Output()
	return string(out), e == nil
}
func repoKey(dir string) (string, bool) {
	top, ok := git(dir, "rev-parse", "--show-toplevel")
	if !ok || !strings.EqualFold(filepath.Clean(strings.TrimSpace(top)), dir) {
		return key("unverified:" + dir), false
	}
	common, ok := git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
	common = filepath.Clean(strings.TrimSpace(common))
	if !ok || !localAdminDir(common) {
		return key("unverified:" + dir), false
	}
	if _, e := os.Lstat(filepath.Join(common, "index.lock")); !os.IsNotExist(e) {
		return key("unverified:" + dir), false
	}
	remote, _ := git(dir, "config", "--local", "--no-includes", "--get", "remote.origin.url")
	return projectKey(common, remote), true
}
func localAdminDir(path string) bool {
	if !fixed(path) {
		return false
	}
	a, e := syscall.GetFileAttributes(wide(path))
	return e == nil && a&0x10 != 0 && a&0x1400 == 0
}

// Git lists only untracked, ignored paths. Never execute a project's cleanup scripts.
func ignored(root string, names ...string) (map[string]bool, bool) {
	out, ok := git(root, append([]string{"ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--"}, names...)...)
	m := map[string]bool{}
	if ok {
		for _, v := range bytes.Split([]byte(out), []byte{0}) {
			if len(v) > 0 {
				m[filepath.FromSlash(string(v))] = true
			}
		}
	}
	return m, ok
}
func discover(roots []string) []string {
	found := map[string]string{}
	var visit func(string, int)
	visit = func(p string, depth int) {
		if !localDir(p) {
			return
		}
		if x, e := os.Lstat(filepath.Join(p, ".git")); e == nil && (x.IsDir() || x.Mode().IsRegular()) {
			found[key(p)] = p
			return
		}
		if depth == 4 {
			return
		}
		es, _ := os.ReadDir(p)
		for _, d := range es {
			if d.IsDir() && !strings.HasPrefix(d.Name(), ".") {
				visit(filepath.Join(p, d.Name()), depth+1)
			}
		}
	}
	for _, r := range roots {
		visit(filepath.Clean(r), 0)
	}
	var paths []string
	for _, p := range found {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	return paths
}
func scan(s Settings, now time.Time) Report {
	rep := Report{NoGit: gitPath() == ""}
	groups := map[string]*Project{}
	add := func(id, name, root string) *Project {
		g := groups[id]
		if g == nil {
			g = &Project{Key: id, Name: name}
			groups[id] = g
		}
		g.Paths = append(g.Paths, root)
		return g
	}
	inspect := func(p, root string, g *Project, r Rule) {
		if r.Days == 0 {
			return
		}
		st, e := checkFile(p, nil)
		if e != nil {
			rep.Skipped++
			return
		}
		g.Bytes += st.Size
		if !st.old(r.Days, now) {
			return
		}
		f := File{p, g.Name, g.Key, root, r, st}
		if s.permits(f, false) {
			rep.Files = append(rep.Files, f)
			g.Count++
		}
	}
	for _, root := range discover(s.Roots) {
		id, ok := repoKey(root)
		g := add(id, filepath.Base(root), root)
		if !ok {
			rep.Skipped++
			continue
		}
		if s.mode(id) == "protect" {
			continue
		}
		paths, ok := ignored(root, ".tmp", ".pytest_cache", "outputs", "output")
		if !ok {
			rep.Skipped++
			continue
		}
		for rel := range paths {
			if !filepath.IsLocal(rel) {
				continue
			}
			p := filepath.Join(root, rel)
			r, valid := currentRule(File{Path: p, Root: root, Key: id})
			if valid {
				inspect(p, root, g, r)
			}
		}
	}
	root := goCache()
	if cacheDir(root) {
		g := add(key("cache:go"), "Go 编译缓存", root)
		if s.mode(g.Key) != "protect" {
			for i := 0; i < 256; i++ {
				d := filepath.Join(root, fmt.Sprintf("%02x", i))
				if !localAdminDir(d) {
					continue
				}
				names, _ := os.ReadDir(d)
				for _, v := range names {
					rel := filepath.Join(filepath.Base(d), v.Name())
					inspect(filepath.Join(root, rel), root, g, goRule(rel))
				}
			}
		}
	}
	for _, g := range groups {
		rep.Projects = append(rep.Projects, *g)
	}
	sort.Slice(rep.Projects, func(i, j int) bool { return rep.Projects[i].Name < rep.Projects[j].Name })
	sort.Slice(rep.Files, func(i, j int) bool { return rep.Files[i].Path < rep.Files[j].Path })
	return rep
}
func clean(s Settings, files []File, auto bool) (count int) {
	for _, f := range files {
		if !s.permits(f, auto) {
			continue
		}
		if f.Key != key("cache:go") {
			if _, ok := currentRule(f); !ok {
				continue
			}
			id, ok := repoKey(f.Root)
			if !ok || id != f.Key {
				continue
			}
			rel, _ := filepath.Rel(f.Root, f.Path)
			m, ok := ignored(f.Root, filepath.ToSlash(rel))
			if !ok || !m[rel] {
				continue
			}
		}
		if _, e := checkFile(f.Path, &f); e == nil {
			count++
		}
	}
	return
}
