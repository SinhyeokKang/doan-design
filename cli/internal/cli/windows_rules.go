package cli

import (
	"regexp"
	"strings"
)

// Windows layout rules stay plain string functions so macOS tests pin them.

// windowsBundle finds Doan.exe from the real path of the bundled CLI, <install>\resources\bin\doan.exe. Names compare
// without case, as the file system does.
func windowsBundle(exe string) (string, bool) {
	parts := strings.FieldsFunc(exe, func(r rune) bool { return r == '\\' || r == '/' })
	n := len(parts)
	if n < 5 || len(parts[0]) != 2 || parts[0][1] != ':' || !strings.HasPrefix(exe, parts[0]) ||
		!strings.EqualFold(parts[n-1], "doan.exe") || !strings.EqualFold(parts[n-2], "bin") || !strings.EqualFold(parts[n-3], "resources") {
		return "", false
	}
	return strings.Join(append(parts[:n-3:n-3], "Doan.exe"), `\`), true
}

// windowsBare is a path both Git Bash and PowerShell run as a bare command word.
var windowsBare = regexp.MustCompile(`^[A-Za-z]:(/[\p{L}\p{N}_.-]+)+$`)

// windowsCommand writes a Windows path with / separators for Git Bash and PowerShell. No quoting runs in both, so a
// path that needs it takes PowerShell's call operator; Git Bash cannot paste that line.
func windowsCommand(path string) string {
	slashed := strings.ReplaceAll(path, `\`, "/")
	if windowsBare.MatchString(slashed) {
		return slashed
	}
	return "& '" + strings.ReplaceAll(slashed, "'", "''") + "'"
}

// windowsBundleNote names the CLI inside the installed app at app (Doan.exe).
func windowsBundleNote(app string) string {
	install := app[:strings.LastIndexAny(app, `\/`)]
	return "\nOnboarding starts with `" + windowsCommand(install+`\resources\bin\doan.exe`) + " onboarding start --json`.\n"
}

// windowsSessionEnv is what a Windows program needs to start at all; the app's child environments use the same list.
var windowsSessionEnv = []string{"SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "USERNAME"}

// windowsLaunchEnv is launchEnv for Windows: the session variables and a fixed system Path, so the caller's agent profile
// (CLAUDE_CONFIG_DIR, CODEX_HOME) and its PATH never reach the app.
func windowsLaunchEnv(getenv func(string) string) []string {
	env := []string{}
	if root := getenv("SystemRoot"); root != "" {
		env = append(env, "Path="+root+`\System32;`+root+`;`+root+`\System32\Wbem;`+root+`\System32\WindowsPowerShell\v1.0\`)
	}
	for _, key := range windowsSessionEnv {
		if v := getenv(key); v != "" {
			env = append(env, key+"="+v)
		}
	}
	return env
}
