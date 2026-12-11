//go:build windows

package cli

import (
	"errors"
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

func onboardingNote(bundle string) string { return windowsBundleNote(bundle, shortPathName) }

func shortPathName(path string) (string, error) {
	long, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n, err := windows.GetShortPathName(long, &buf[0], uint32(len(buf)))
	if err != nil {
		return "", err
	}
	if n == 0 || int(n) >= len(buf) {
		return "", errors.New("no short path")
	}
	return windows.UTF16ToString(buf[:n]), nil
}

// launchBundle starts Doan.exe directly, detached from this console so closing the terminal leaves the app running. It
// gets the user's default environment, as from File Explorer, so the shell's agent profile and PATH stay behind.
func launchBundle(app string, background bool) error {
	args := []string{}
	if background {
		args = append(args, backgroundLaunchFlag)
	}
	cmd := exec.Command(app, args...)
	env, err := userEnvironment()
	if err != nil {
		return err
	}
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// userEnvironment is the user's default environment block. CreateEnvironmentBlock needs a real token with
// TOKEN_QUERY and TOKEN_DUPLICATE; the current-process pseudo token does not carry them.
func userEnvironment() ([]string, error) {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY|windows.TOKEN_DUPLICATE, &token); err != nil {
		return nil, err
	}
	defer token.Close()
	return token.Environ(false)
}
