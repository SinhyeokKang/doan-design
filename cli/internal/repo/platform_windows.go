//go:build windows

package repo

import "golang.org/x/sys/windows"

const windowsNames = true

// platformMissing are Windows' answers for a name it cannot hold or resolve, which macOS reports as ENOENT or ELOOP.
var platformMissing = []error{windows.ERROR_INVALID_NAME, windows.ERROR_CANT_RESOLVE_FILENAME, windows.ERROR_FILENAME_EXCED_RANGE, windows.ERROR_DIRECTORY}

// platformNotDir are Windows' answers for a path through a file, which macOS reports as ENOTDIR.
var platformNotDir = []error{windows.ERROR_PATH_NOT_FOUND, windows.ERROR_DIRECTORY}
