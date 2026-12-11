//go:build windows

package cli

// Windows has no O_NOFOLLOW; every use pairs it with O_EXCL, whose CREATE_NEW already fails on an existing link.
const syscallNoFollow = 0
