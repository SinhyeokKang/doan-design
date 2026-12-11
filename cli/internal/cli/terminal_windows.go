//go:build windows

package cli

import (
	"os"

	"golang.org/x/sys/windows"
)

// isTerminal is true for a console handle, the only kind GetConsoleMode accepts.
func isTerminal(file *os.File) bool {
	var mode uint32
	return windows.GetConsoleMode(windows.Handle(file.Fd()), &mode) == nil
}
