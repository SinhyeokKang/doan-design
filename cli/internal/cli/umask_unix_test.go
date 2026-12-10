//go:build !windows

package cli

import "syscall"

func currentUmask() int {
	umask := syscall.Umask(0)
	syscall.Umask(umask)
	return umask
}
