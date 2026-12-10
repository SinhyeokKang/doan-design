//go:build windows

package export

import (
	"errors"
	"os"
	"path/filepath"
)

// openNoFollow refuses any segment under realRoot that is a link or another reparse point, then opens the file.
// Windows has no O_NOFOLLOW: a segment swapped between the check and the open is a known limit.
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
	file, err := os.Open(current)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: rel, Err: err}
	}
	return file, nil
}
