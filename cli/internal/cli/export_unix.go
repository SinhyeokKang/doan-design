//go:build !windows

package cli

import "syscall"

const syscallNoFollow = syscall.O_NOFOLLOW
