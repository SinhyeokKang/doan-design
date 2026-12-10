package repo

import (
	"strings"
	"testing"
)

// Windows cannot lock a directory handle, so a per-user lock file stands in, named by the directory without case.
func TestWindowsLockNameIgnoresCaseAndSeparatesDirectories(t *testing.T) {
	a := windowsLockName(`C:\Users\홍길동\Project`)
	if a != windowsLockName(`c:\users\홍길동\PROJECT`) {
		t.Fatal("two spellings of one directory take different locks")
	}
	if a == windowsLockName(`C:\Users\홍길동\Project\.git`) {
		t.Fatal("two directories share a lock")
	}
	if !strings.HasSuffix(a, ".lock") || strings.ContainsAny(a, `\/:`) {
		t.Fatalf("lock name %q is not a plain file name", a)
	}
}
