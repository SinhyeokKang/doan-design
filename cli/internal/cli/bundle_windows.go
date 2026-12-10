//go:build windows

package cli

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows"
)

// ownBundle finds Doan.exe two folders above this CLI (windowsBundle). Like macBundle it is membership, not authenticity.
func ownBundle(executable func() (string, error)) (string, bool) {
	if executable == nil {
		return "", false
	}
	path, e := executable()
	if e != nil {
		return "", false
	}
	real, e := filepath.EvalSymlinks(path)
	if e != nil {
		return "", false
	}
	app, ok := windowsBundle(real)
	if !ok {
		return "", false
	}
	info, e := os.Lstat(app)
	if e != nil || !info.Mode().IsRegular() {
		return "", false
	}
	return app, true
}

func onboardingNote(bundle string) string { return windowsBundleNote(bundle) }

// launchBundle starts Doan.exe directly, detached from this console so closing the terminal leaves the app running.
func launchBundle(app string, background bool) error {
	args := []string{}
	if background {
		args = append(args, backgroundLaunchFlag)
	}
	cmd := exec.Command(app, args...)
	cmd.Env = windowsLaunchEnv(os.Getenv)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
