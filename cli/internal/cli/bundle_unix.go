//go:build !windows

package cli

import (
	"context"
	"errors"
	"runtime"
)

func ownBundle(executable func() (string, error)) (string, bool) { return macBundle(executable) }

func onboardingNote(bundle string) string { return bundleNote(bundle) }

// launchBundle opens the app through LaunchServices without this shell's environment. Foreground brings it to the
// front; background leaves the app in use in front.
func launchBundle(bundle string, background bool) error {
	if runtime.GOOS != "darwin" {
		return errors.New("opening Doan is supported only on macOS")
	}
	ctx, cancel := context.WithTimeout(context.Background(), bootstrapTimeout)
	defer cancel()
	return launchCommand(ctx, bundle, background).Run()
}
