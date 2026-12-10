//go:build !windows

package repo

// windowsNames is false here: names Windows would read as another one are legal on macOS.
const windowsNames = false

var platformMissing []error

var platformNotDir []error
