package repo

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// windowsLockName names the lock file that stands in for a directory lock on Windows; Windows paths ignore case.
func windowsLockName(dir string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(dir)))
	return hex.EncodeToString(sum[:16]) + ".lock"
}
