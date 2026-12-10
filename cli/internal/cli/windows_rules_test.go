package cli

import (
	"errors"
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

// The onboarding line uses / separators, which Git Bash and PowerShell both run. A path with a space first tries its
// 8.3 short form, which has none; only a path no bare word can carry falls back to PowerShell's call operator.
func TestWindowsCommandQuotesForGitBashAndPowerShell(t *testing.T) {
	short := map[string]string{
		`C:\Users\John Smith\AppData\Local\Programs\Doan\resources\bin\doan.exe`: `C:\Users\JOHNSM~1\AppData\Local\Programs\Doan\resources\bin\doan.exe`,
		`C:\Users\홍 길동\Doan\resources\bin\doan.exe`:                              `C:\Users\홍 길동\Doan\resources\bin\doan.exe`,
	}
	shortPath := func(p string) (string, error) {
		if s, ok := short[p]; ok {
			return s, nil
		}
		return "", errors.New("no short name")
	}
	for _, tt := range []struct{ path, want string }{
		{`C:\Users\me\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:/Users/me/AppData/Local/Programs/Doan/resources/bin/doan.exe`},
		{`C:\Users\홍길동\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:/Users/홍길동/AppData/Local/Programs/Doan/resources/bin/doan.exe`},
		{`C:\Users\John Smith\AppData\Local\Programs\Doan\resources\bin\doan.exe`, `C:/Users/JOHNSM~1/AppData/Local/Programs/Doan/resources/bin/doan.exe`},
		{`C:\Users\O'Brien\Doan\resources\bin\doan.exe`, `& 'C:/Users/O''Brien/Doan/resources/bin/doan.exe'`},
		{`C:\Users\a$b\Doan\resources\bin\doan.exe`, `& 'C:/Users/a$b/Doan/resources/bin/doan.exe'`},
		{`C:\Users\홍 길동\Doan\resources\bin\doan.exe`, `& 'C:/Users/홍 길동/Doan/resources/bin/doan.exe'`},
	} {
		if got := windowsCommand(tt.path, shortPath); got != tt.want {
			t.Errorf("windowsCommand(%q) = %q, want %q", tt.path, got, tt.want)
		}
	}
}

func TestWindowsBundleNoteNamesTheBundledCLI(t *testing.T) {
	noShort := func(string) (string, error) { return "", errors.New("none") }
	got := windowsBundleNote(`C:\Users\홍길동\AppData\Local\Programs\Doan\Doan.exe`, noShort)
	want := "\nOnboarding starts with `C:/Users/홍길동/AppData/Local/Programs/Doan/resources/bin/doan.exe onboarding start --json`.\n"
	if got != want {
		t.Fatalf("%q", got)
	}
	if got := windowsBundleNote("Doan.exe", noShort); got != "" {
		t.Fatalf("an app path with no folder gave a note: %q", got)
	}
}
