package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T) (string, Settings) {
	t.Helper()
	if gitPath() == "" {
		t.Fatal("Test requires Git for Windows")
	}
	root := t.TempDir()
	// Never scan a developer’s live Go cache during a test.
	t.Setenv("LOCALAPPDATA", filepath.Join(root, "isolated"))
	if !localDir(root) {
		t.Fatal("Set TEMP and TMP to a local directory outside AppData:", root)
	}
	if _, ok := git(root, "init", "-q"); !ok {
		t.Fatal("git init")
	}
	write(t, filepath.Join(root, ".gitignore"), "outputs/\n.tmp/\n")
	s := defaults()
	s.Roots = []string{root}
	future := time.Now().Add(11 * 24 * time.Hour)
	clock = func() time.Time { return future }
	t.Cleanup(func() { clock = time.Now })
	return root, s
}
func write(t *testing.T, name, data string) {
	t.Helper()
	if e := os.MkdirAll(filepath.Dir(name), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(name, []byte(data), 0600); e != nil {
		t.Fatal(e)
	}
}
func inRepo(r Report, root string) []File {
	var files []File
	for _, f := range r.Files {
		if f.Root == root {
			files = append(files, f)
		}
	}
	return files
}
func TestWindowsScanAndConsent(t *testing.T) {
	root, s := fixture(t)
	img := filepath.Join(root, "outputs", "测试日报_20261217.png")
	tracked := filepath.Join(root, ".tmp", "debug.log")
	write(t, img, "one")
	write(t, tracked, "two")
	if _, ok := git(root, "add", "-f", ".tmp/debug.log"); !ok {
		t.Fatal("add")
	}
	if n := len(inRepo(scan(s, time.Now()), root)); n != 0 {
		t.Fatal("fresh", n)
	}
	files := inRepo(scan(s, clock()), root)
	if len(files) != 1 || files[0].Path != img || files[0].Rule.Days != 3 {
		t.Fatal("selection", files)
	}
	if clean(s, files, true) != 0 {
		t.Fatal("unapproved")
	}
	if _, e := os.Stat(img); e != nil {
		t.Fatal("changed on scan")
	}
	s.Modes[files[0].Key] = "protect"
	if clean(s, files, false) != 0 {
		t.Fatal("protected")
	}
	s.Modes[files[0].Key] = "manual"
	if clean(s, files, false) != 1 {
		t.Fatal("did not remove eligible test fixture")
	}
	if _, e := os.Stat(img); !os.IsNotExist(e) {
		t.Fatal("expected missing")
	}
	if _, e := os.Stat(tracked); e != nil {
		t.Fatal("tracked file touched")
	}
}
func TestWindowsChangedAndLocked(t *testing.T) {
	root, s := fixture(t)
	p := filepath.Join(root, ".tmp", "debug.log")
	write(t, p, "sample")
	files := inRepo(scan(s, clock()), root)
	if len(files) != 1 {
		t.Fatal(files)
	}
	write(t, p, "changed content")
	if clean(s, files, false) != 0 {
		t.Fatal("stale")
	}
	files = inRepo(scan(s, clock()), root)
	if len(files) != 1 {
		t.Fatal("rescan")
	}
	f, e := os.Open(p)
	if e != nil {
		t.Fatal(e)
	}
	if clean(s, files, false) != 0 {
		f.Close()
		t.Fatal("in use")
	}
	f.Close()
	if e = os.Link(p, filepath.Join(root, "second")); e != nil {
		t.Fatal(e)
	}
	if len(inRepo(scan(s, clock()), root)) != 0 || clean(s, files, false) != 0 {
		t.Fatal("hard link")
	}
}
func TestWindowsRevokedAndReparse(t *testing.T) {
	root, s := fixture(t)
	p := filepath.Join(root, "outputs", "日报.png")
	write(t, p, "report")
	files := inRepo(scan(s, clock()), root)
	if len(files) != 1 {
		t.Fatal(files)
	}
	write(t, filepath.Join(root, ".gitignore"), "")
	if clean(s, files, false) != 0 {
		t.Fatal("ignore revoked")
	}
	if e := os.Symlink(filepath.Dir(p), filepath.Join(root, "alias")); e == nil && localDir(filepath.Join(root, "alias")) {
		t.Fatal("link")
	}
	if _, e := os.Stat(p); e != nil {
		t.Fatal(e)
	}
	if !strings.HasPrefix(p, root) {
		t.Fatal("outside test root")
	}
}
func TestWindowsMeter(t *testing.T) {
	dir := t.TempDir()
	if f, v, ok := disk(filepath.VolumeName(dir) + "\\"); !ok || v == 0 || f > v {
		t.Fatal("disk readings")
	}
}
