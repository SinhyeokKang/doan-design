//go:build windows

package cli

// Windows has no umask.
func currentUmask() int { return 0 }
