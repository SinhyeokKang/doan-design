//go:build !windows

package export

import (
	"os"
	"path"
	"strings"

	"golang.org/x/sys/unix"
)

// openNoFollow opens rel under realRoot one segment at a time with O_NOFOLLOW.
func openNoFollow(realRoot, rel string, parts []string) (*os.File, error) {
	dirs := append(strings.Split(strings.TrimPrefix(realRoot, "/"), "/"), parts[:len(parts)-1]...)
	fd, err := unix.Open("/", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	for _, part := range dirs {
		if part == "" {
			continue
		}
		next, err := unix.Openat(fd, part, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		unix.Close(fd)
		if err != nil {
			return nil, &os.PathError{Op: "open", Path: rel, Err: err}
		}
		fd = next
	}
	// NONBLOCK keeps a FIFO swapped in for the file from hanging the export.
	last, err := unix.Openat(fd, parts[len(parts)-1], unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	unix.Close(fd)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	return os.NewFile(uintptr(last), path.Base(rel)), nil
}
