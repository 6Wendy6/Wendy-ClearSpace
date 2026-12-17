package main

import (
	"strings"
	"testing"
	"time"
)

func TestRules(t *testing.T) {
	for p, d := range map[string]int{
		"outputs/task/归还日报_1216_归还预览.PNG": 3, ".tmp/日报图.png": 3, "outputs/daily-report-20261217.jpg": 3,
		"outputs/x/账单日报.png": 0, "outputs/验收日报.png": 0, ".tmp/one-off/backup.xlsx": 0,
		".tmp/one-off/临时.xlsx": 7, ".tmp/preview.jpg": 7, ".tmp/debug-20261212.log": 10, ".pytest_cache/v/cache/nodeids": 10,
		"outputs/日报.xlsx": 0, "outputs/日报/照片.jpg": 0, ".tmp/.env": 0, ".tmp/debug.log.bak": 0,
		"outputs/../日报.png": 0, "outputs/nested/.git/日报.png": 0, "outputs/one-off/package-lock.json": 0,
		"outputs/one-off/data.db": 0, "outputs/one-off/readme.txt": 0, ".tmp/one-off/a.go": 0, ".tmp/one-off/b.sql.txt": 0,
		"outputs/临时导出-a.csv": 7, "outputs/素材/日报.png": 0, "outputs/tmp.png:hidden": 0, "Downloads/日报.png": 0,
	} {
		if r := classify(p); r.Days != d {
			t.Errorf("%s: %v expected %d", p, r, d)
		}
	}
	if goRule("aa/"+strings.Repeat("a", 64)+"-d").Days != 10 || goRule("aa/"+strings.Repeat("b", 64)+"-a").Days != 0 {
		t.Fatal("cache")
	}
}
func TestBoundary(t *testing.T) {
	n := time.Now()
	for _, d := range []int{3, 7, 10} {
		s := Stamp{Write: n.Add(-time.Duration(d) * 24 * time.Hour).UnixNano()}
		if s.old(d, n) || !s.old(d, n.Add(time.Second)) {
			t.Fatal(d)
		}
		s.Access = n.UnixNano()
		if s.old(d, n.Add(time.Minute)) {
			t.Fatal("access")
		}
	}
}
func TestConsent(t *testing.T) {
	s := defaults()
	f := File{Path: "demo", Key: "k", Rule: Rule{"日报图片", 3}}
	if s.permits(f, true) || !s.permits(f, false) {
		t.Fatal("default")
	}
	s.Daily = true
	s.Outputs = true
	if s.permits(f, true) {
		t.Fatal("manual")
	}
	s.Modes["k"] = "auto"
	s.Outputs = false
	if s.permits(f, true) {
		t.Fatal("one-off off")
	}
	s.Outputs = true
	if !s.permits(f, true) {
		t.Fatal("auto")
	}
	s.Kept[key(f.Path)] = true
	if s.permits(f, false) || s.permits(f, true) {
		t.Fatal("keep")
	}
	delete(s.Kept, key(f.Path))
	s.Modes["k"] = "protect"
	if s.permits(f, false) || s.permits(f, true) {
		t.Fatal("protected")
	}
	n := time.Date(2026, 12, 1, 10, 30, 0, 0, time.Local)
	if s.due(n.Add(-time.Minute)) || !s.due(n) {
		t.Fatal("clock")
	}
	s.Last = n.Format("2006-01-02")
	if s.due(n) {
		t.Fatal("twice")
	}
}
func TestGroups(t *testing.T) {
	if projectKey("a", "git@github.com:Org/Demo.git") != projectKey("b", "https://github.com/org/demo") || projectKey("a", "") == projectKey("b", "") {
		t.Fatal("repo identity")
	}
}
