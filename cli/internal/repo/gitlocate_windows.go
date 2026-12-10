//go:build windows

package repo

func locateGit(host GitHost) string {
	path, _ := lookupEnvFold(host.Environ, "PATH")
	return LocateWindowsGit(path, host.Executable)
}

func gitEnv(base []string) []string { return WindowsGitEnv(base) }
