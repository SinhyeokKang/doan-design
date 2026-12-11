//go:build !windows

package repo

func locateGit(host GitHost) string {
	path, _ := lookupEnv(host.Environ, "PATH")
	developerDir, _ := lookupEnv(host.Environ, "DEVELOPER_DIR")
	return LocateGit(path, ActiveDeveloperDir(developerDir, host.Readlink), host.Executable, host.Realpath)
}

func gitEnv(base []string) []string { return GitEnv(base) }
