package main

import (
	"crypto/sha256"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type Rule struct {
	Name string
	Days int
}
type File struct {
	Path, Project, Key, Root string
	Rule                     Rule
	Stamp                    Stamp
}
type Stamp struct {
	ID, Size                        uint64
	Volume                          uint32
	Write, Access, Created, Changed int64
}
type Project struct {
	Key, Name string
	Paths     []string
	Bytes     uint64
	Count     int
}
type Settings struct {
	Warn           float64
	Roots          []string
	Modes          map[string]string
	Kept           map[string]bool
	Daily, Outputs bool
	Last           string
	History        []string
}
type Report struct {
	Files    []File
	Projects []Project
	Skipped  int
	NoGit    bool
}

func defaults() Settings {
	return Settings{Warn: 80, Modes: map[string]string{}, Kept: map[string]bool{}}
}
func key(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.ToLower(s)))) }
func (s Settings) mode(id string) string {
	switch s.Modes[id] {
	case "auto", "protect", "manual":
		return s.Modes[id]
	case "":
		return "manual"
	}
	return "protect"
}
func (s Settings) permits(f File, auto bool) bool {
	if s.Kept[key(f.Path)] || s.mode(f.Key) == "protect" {
		return false
	}
	return !auto || (s.Daily && s.mode(f.Key) == "auto" && (f.Rule.Days == 10 || s.Outputs))
}
func (s Settings) due(now time.Time) bool {
	return s.Daily && now.Format("15:04") >= "10:30" && s.Last < now.Format("2006-01-02")
}
func (s Stamp) old(days int, now time.Time) bool {
	return days > 0 && max(s.Write, s.Access, s.Created, s.Changed) < now.Add(-time.Duration(days)*24*time.Hour).UnixNano()
}

var (
	protected = regexp.MustCompile("(?i)验收|合同|备份|凭证|回执|签字|收据|原图|素材|审批|输入|证据|签名|发票|正式|保留|交付|原始|配置|密钥|上传|存档|归档|模板|对账|核对|客户|统计|消账|账单|明细|工资|结算|财务|订单|审计|发货|报销|附件|身份证|银行卡|密码|credential|backup|raw|secret|token|database|invoice|upload|input|template|receipt|original|evidence|fixture|archive|attachment|private|config|final|contract|deliverable|signed|password|license|approval|payroll|ledger|readme|manifest|changelog|requirements|[.](env|lock|key|pem|bak|orig|db|sql)")
	daily     = regexp.MustCompile("(?i)(日报|(^|[-_ .])daily[-_ ]report)(图|卡片)?([-_ ]?(20[0-9]{2}[-_.]?)?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01]))?([-_ ]?(归还|速览|四卡合并|合并)?(预览图?|preview))?$")
	preview   = regexp.MustCompile("(?i)((^|[-_. ])(preview|test-screenshot|debug-screenshot)|预览图?|临时截图|调试截图|测试截图)([-_ ]?[0-9-]{1,16})?$")
	once      = regexp.MustCompile("(?i)^(一次性|临时导出|临时预览|one[-_]?off|temp[-_]preview)[-_ ]")
	logName   = regexp.MustCompile("^(debug|build|test|trace|compile|preview|lint)([-_]?[0-9]{1,14})?[.](log|tsbuildinfo|pcm)$")
	goName    = regexp.MustCompile("^([a-f0-9]{2})/[0-9a-f]{64}-[ad]$")
	github    = regexp.MustCompile("(?i)^(https://github[.]com/|git@github[.]com:|ssh://git@github[.]com/)([a-z0-9_.-]+/[a-z0-9_.-]+)$")
	forbidden = regexp.MustCompile("(?i)(^|/)([.][.]?|[.]git|[.]ssh|[.]aws|[.]env|node_modules|backups?|uploads?|data|dist|build|vendor|documents and settings|onedrive[^/]*|windows|appdata|program files( [(]x86[)])?|programdata|[$]recycle[.]bin|system volume information)(/|$)")
)

func projectKey(common, remote string) string {
	m := github.FindStringSubmatch(strings.TrimSuffix(strings.TrimSpace(remote), "/"))
	if m != nil {
		return key("github:" + strings.TrimSuffix(strings.ToLower(m[2]), ".git"))
	}
	return key("local:" + filepath.Clean(common))
}

// Limit classification to paths relative to a verified repository. Folder names
// never establish that an image is a daily report.
func classify(rel string) Rule {
	rel = strings.ReplaceAll(rel, "\\", "/")
	if strings.ContainsAny(rel, ":\r\n\t") || forbidden.MatchString(rel) || protected.MatchString(rel) {
		return Rule{}
	}
	parts := strings.Split(rel, "/")
	if len(parts) < 2 || len(parts) > 7 {
		return Rule{}
	}
	for _, p := range parts[1:] {
		if p == "" || strings.HasPrefix(p, ".") || strings.HasPrefix(p, "~") || strings.HasSuffix(p, ".") || strings.HasSuffix(p, " ") {
			return Rule{}
		}
	}
	name := parts[len(parts)-1]
	if rel == ".pytest_cache/v/cache/nodeids" || rel == ".pytest_cache/v/cache/stepwise" || (parts[0] == ".tmp" && len(parts) == 2 && logName.MatchString(name)) {
		return Rule{"项目缓存", 10}
	}
	if parts[0] != ".tmp" && parts[0] != "output" && parts[0] != "outputs" {
		return Rule{}
	}
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	switch strings.ToLower(ext) {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
		if daily.MatchString(stem) {
			return Rule{"日报图片", 3}
		}
		if preview.MatchString(stem) {
			return Rule{"预览图片", 7}
		}
	case ".xlsx", ".xls", ".csv", ".docx", ".doc", ".pdf", ".pptx", ".txt":
	default:
		return Rule{}
	}
	if once.MatchString(stem) || (len(parts) > 2 && (parts[1] == "one-off" || parts[1] == "一次性")) {
		return Rule{"一次性文件", 7}
	}
	return Rule{}
}
func goRule(rel string) Rule {
	rel = filepath.ToSlash(rel)
	if goName.MatchString(rel) && rel[:2] == rel[3:5] {
		return Rule{"Go 编译缓存", 10}
	}
	return Rule{}
}
func gb(n uint64) string { return fmt.Sprintf("%.2f GB", float64(n)/1e9) }
func size(n uint64) string {
	if n >= 1e9 {
		return gb(n)
	}
	if n >= 1e6 {
		return fmt.Sprintf("%.2f MB", float64(n)/1e6)
	}
	return fmt.Sprintf("%.1f KB", float64(n)/1e3)
}
