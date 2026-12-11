package repo

import "strings"

// Windows git rules stay plain string functions so macOS tests pin them.

// WindowsSessionEnv is what a Windows program needs to start at all; every child environment the CLI builds keeps it.
var WindowsSessionEnv = []string{"SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "USERNAME"}

// lookupEnvFold is lookupEnv with Windows' case-insensitive names.
func lookupEnvFold(environ []string, name string) (string, bool) {
	for i := len(environ) - 1; i >= 0; i-- {
		key, value, ok := strings.Cut(environ[i], "=")
		if ok && strings.EqualFold(key, name) {
			return value, true
		}
	}
	return "", false
}

func windowsAbs(path string) bool {
	return len(path) >= 3 && path[1] == ':' && (path[2] == '\\' || path[2] == '/') &&
		('A' <= path[0] && path[0] <= 'Z' || 'a' <= path[0] && path[0] <= 'z')
}

// LocateWindowsGit is the first git.exe on a Windows Path; there is no Command Line Tools shim to check.
func LocateWindowsGit(path string, executable func(string) bool) string {
	for _, dir := range strings.Split(path, ";") {
		dir = strings.Trim(dir, `"`)
		if !windowsAbs(dir) || strings.ContainsRune(dir, 0) {
			continue
		}
		candidate := strings.TrimRight(dir, `\/`) + `\git.exe`
		if executable(candidate) {
			return candidate
		}
	}
	return ""
}

// WindowsGitEnv is GitEnv for Windows: the session variables too, matched without case, with PATH written as Path.
func WindowsGitEnv(base []string) []string {
	env := []string{}
	for _, name := range append([]string{"HOME", "Path", "LANG"}, WindowsSessionEnv...) {
		if value, ok := lookupEnvFold(base, name); ok {
			env = append(env, name+"="+value)
		}
	}
	return append(env, "GIT_TERMINAL_PROMPT=0")
}
