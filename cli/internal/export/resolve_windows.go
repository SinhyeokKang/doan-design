//go:build windows

package export

import (
	"errors"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
)

var errOutsideRoot = errors.New("opened outside the repository")

// openNoFollow refuses any segment under realRoot that is a link or another reparse point, then opens the file. Windows
// has no O_NOFOLLOW, so the open handle's final path is checked against the root's: a segment swapped for a junction
// between the check and the open leads elsewhere and is refused.
func openNoFollow(realRoot, rel string, parts []string) (*os.File, error) {
	current := realRoot
	for i, part := range parts {
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if err != nil {
			return nil, &os.PathError{Op: "open", Path: rel, Err: err}
		}
		if info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 || (i < len(parts)-1 && !info.IsDir()) {
			return nil, &os.PathError{Op: "open", Path: rel, Err: errors.New("not a plain path segment")}
		}
	}
	root, err := os.Open(realRoot)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	rootPath, err := finalPath(root)
	root.Close()
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	file, err := os.Open(current)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	if opened, err := finalPath(file); err != nil || !insideFinalRoot(rootPath, opened) {
		file.Close()
		if err == nil {
			err = errOutsideRoot
		}
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	return file, nil
}

func finalPath(f *os.File) (string, error) {
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n, err := windows.GetFinalPathNameByHandle(windows.Handle(f.Fd()), &buf[0], uint32(len(buf)), 0) // FILE_NAME_NORMALIZED|VOLUME_NAME_DOS: \\?\C:\…
	if err != nil {
		return "", err
	}
	if int(n) >= len(buf) {
		return "", errors.New("final path too long")
	}
	return windows.UTF16ToString(buf[:n]), nil
}
