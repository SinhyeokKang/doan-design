package repo

import (
	"reflect"
	"slices"
	"testing"
)

// Windows takes the first git.exe on Path; there is no Command Line Tools shim to check.
func TestLocateWindowsGitTakesTheFirstGitExe(t *testing.T) {
	executable := func(set ...string) func(string) bool {
		return func(path string) bool { return slices.Contains(set, path) }
	}
	path := `C:\Users\홍길동\bin;relative\bin;C:\Program Files\Git\cmd\;C:\Other\Git\cmd`
	if got := LocateWindowsGit(path, executable(`C:\Program Files\Git\cmd\git.exe`, `C:\Other\Git\cmd\git.exe`)); got != `C:\Program Files\Git\cmd\git.exe` {
		t.Fatalf("got %q", got)
	}
	if got := LocateWindowsGit(path, executable(`relative\bin\git.exe`)); got != "" {
		t.Fatalf("a relative Path entry was used: %q", got)
	}
	if got := LocateWindowsGit("", executable()); got != "" {
		t.Fatalf("got %q", got)
	}
}

// Windows variable names have no fixed case: Path stays Path, and a GIT_* in any case stays behind.
func TestWindowsGitEnvIsAnAllowList(t *testing.T) {
	base := []string{
		`Path=C:\Program Files\Git\cmd;C:\Windows\System32`, `SystemRoot=C:\Windows`, `USERPROFILE=C:\Users\홍길동`,
		`HOME=C:\Users\홍길동`, `TEMP=C:\Temp`, `tmp=C:\Temp`, `ComSpec=C:\Windows\System32\cmd.exe`, `PATHEXT=.COM;.EXE;.BAT;.CMD`,
		`APPDATA=C:\Users\홍길동\AppData\Roaming`, `LOCALAPPDATA=C:\Users\홍길동\AppData\Local`, `USERNAME=홍길동`, `LANG=ko_KR.UTF-8`,
		`GIT_DIR=C:\elsewhere\.git`, `git_work_tree=C:\elsewhere`, `GIT_TERMINAL_PROMPT=1`, `CLAUDE_CONFIG_DIR=C:\profile`,
	}
	got := WindowsGitEnv(base)
	slices.Sort(got)
	want := []string{
		`APPDATA=C:\Users\홍길동\AppData\Roaming`, `ComSpec=C:\Windows\System32\cmd.exe`, "GIT_TERMINAL_PROMPT=0", `HOME=C:\Users\홍길동`,
		"LANG=ko_KR.UTF-8", `LOCALAPPDATA=C:\Users\홍길동\AppData\Local`, `PATHEXT=.COM;.EXE;.BAT;.CMD`,
		`Path=C:\Program Files\Git\cmd;C:\Windows\System32`, `SystemRoot=C:\Windows`, `TEMP=C:\Temp`, `TMP=C:\Temp`,
		`USERNAME=홍길동`, `USERPROFILE=C:\Users\홍길동`,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("WindowsGitEnv =\n%v\nwant\n%v", got, want)
	}
}
