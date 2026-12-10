package repo

import "fmt"

// windowsLockName names the lock file that stands in for a directory lock on Windows, by the directory's file id
// (volume serial and file index), so every path to one directory takes the same lock.
func windowsLockName(volume, indexHigh, indexLow uint32) string {
	return fmt.Sprintf("%08x-%08x%08x.lock", volume, indexHigh, indexLow)
}
