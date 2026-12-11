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

// windowsBare is a path both Git Bash and PowerShell run as a bare command word; `~` is literal inside a word for both.
var windowsBare = regexp.MustCompile(`^[A-Za-z]:(/[\p{L}\p{N}_.~-]+)+$`)

// windowsCommand writes a Windows path with / separators for Git Bash and PowerShell. A path that needs quoting tries
// its 8.3 short form, which has no spaces; when that still needs quoting, no form runs in both shells, so it takes
// PowerShell's call operator and Git Bash cannot paste that line.
func windowsCommand(path string, shortPath func(string) (string, error)) string {
	slashed := strings.ReplaceAll(path, `\`, "/")
	if windowsBare.MatchString(slashed) {
		return slashed
	}
	if short, err := shortPath(path); err == nil {
		if s := strings.ReplaceAll(short, `\`, "/"); windowsBare.MatchString(s) {
			return s
		}
	}
	return "& '" + strings.ReplaceAll(slashed, "'", "''") + "'"
}

// windowsBundleNote names the CLI inside the installed app at app (Doan.exe), or nothing for a path with no folder.
func windowsBundleNote(app string, shortPath func(string) (string, error)) string {
	cut := strings.LastIndexAny(app, `\/`)
	if cut < 0 {
		return ""
	}
	return "\nOnboarding starts with `" + windowsCommand(app[:cut]+`\resources\bin\doan.exe`, shortPath) + " onboarding start --json`.\n"
}
