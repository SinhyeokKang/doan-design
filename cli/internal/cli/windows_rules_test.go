package cli

import (
	"strings"
	"testing"
)

func TestWindowsBundleFindsTheAppNextToItsResources(t *testing.T) {
	for _, tt := range []struct{ exe, app string }{
		{`C:\Users\me\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:\Users\me\AppData\Local\Programs\Doan\Doan.exe`},
		{`C:\Users\홍길동\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:\Users\홍길동\AppData\Local\Programs\Doan\Doan.exe`},
		{`D:\My Apps\Doan\Resources\BIN\DOAN.EXE`, `D:\My Apps\Doan\Doan.exe`},
	} {
		if got, ok := windowsBundle(tt.exe); !ok || got != tt.app {
			t.Errorf("windowsBundle(%q) = %q, %v; want %q", tt.exe, got, ok, tt.app)
		}
	}
	for _, exe := range []string{
		`C:\tools\doan.exe`,
		`C:\Doan\resources\doan.exe`,
		`C:\Doan\resources\bin\doan`,
		`C:\Doan\lib\bin\doan.exe`,
		`C:\resources\bin\doan.exe`,
		`resources\bin\doan.exe`,
		`/Applications/Doan.app/Contents/Resources/bin/doan`,
		``,
	} {
		if got, ok := windowsBundle(exe); ok {
			t.Errorf("windowsBundle(%q) = %q, want no app", exe, got)
		}
	}
}

// The onboarding line uses / separators, which Git Bash and PowerShell both run; a path no bare word can carry falls
// back to PowerShell's call operator.
func TestWindowsCommandQuotesForGitBashAndPowerShell(t *testing.T) {
	for _, tt := range []struct{ path, want string }{
		{`C:\Users\me\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:/Users/me/AppData/Local/Programs/Doan/resources/bin/doan.exe`},
		{`C:\Users\홍길동\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:/Users/홍길동/AppData/Local/Programs/Doan/resources/bin/doan.exe`},
		{`C:\Users\John Smith\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `& 'C:/Users/John Smith/AppData/Local/Programs/Doan/resources/bin/doan.exe'`},
		{`C:\Users\O'Brien\Doan\resources\bin\doan.exe`, `& 'C:/Users/O''Brien/Doan/resources/bin/doan.exe'`},
		{`C:\Users\a$b\Doan\resources\bin\doan.exe`, `& 'C:/Users/a$b/Doan/resources/bin/doan.exe'`},
		{`C:\Users\홍 길동\Doan\resources\bin\doan.exe`, `& 'C:/Users/홍 길동/Doan/resources/bin/doan.exe'`},
	} {
		if got := windowsCommand(tt.path); got != tt.want {
			t.Errorf("windowsCommand(%q) = %q, want %q", tt.path, got, tt.want)
		}
	}
}

func TestWindowsBundleNoteNamesTheBundledCLI(t *testing.T) {
	got := windowsBundleNote(`C:\Users\홍길동\AppData\Local\Programs\Doan\Doan.exe`)
	want := "\nOnboarding starts with `C:/Users/홍길동/AppData/Local/Programs/Doan/resources/bin/doan.exe onboarding start --json`.\n"
	if got != want {
		t.Fatalf("%q", got)
	}
}

// The app gets only what a fresh Windows session has: the caller's agent profile and PATH stay behind.
func TestWindowsLaunchEnvKeepsOnlyTheSessionVariables(t *testing.T) {
	env := map[string]string{
		"SystemRoot": `C:\Windows`, "USERPROFILE": `C:\Users\홍길동`, "APPDATA": `C:\Users\홍길동\AppData\Roaming`,
		"LOCALAPPDATA": `C:\Users\홍길동\AppData\Local`, "TEMP": `C:\Users\홍길동\AppData\Local\Temp`, "USERNAME": "홍길동",
		"PATH": `C:\agent\shims`, "CLAUDE_CONFIG_DIR": `C:\profile`, "CODEX_HOME": `C:\codex`,
	}
	got := windowsLaunchEnv(func(k string) string { return env[k] })
	want := []string{
		`Path=C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0\`,
		`SystemRoot=C:\Windows`, `TEMP=C:\Users\홍길동\AppData\Local\Temp`, `APPDATA=C:\Users\홍길동\AppData\Roaming`,
		`LOCALAPPDATA=C:\Users\홍길동\AppData\Local`, `USERPROFILE=C:\Users\홍길동`, `USERNAME=홍길동`,
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("got\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}
