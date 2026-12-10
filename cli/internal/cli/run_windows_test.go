//go:build windows

package cli

import (
	"path/filepath"
	"testing"
)

func TestRuntimePathIsUnderAppDataOnWindows(t *testing.T) {
	appData := filepath.Join(t.TempDir(), "홍길동", "AppData", "Roaming")
	t.Setenv("APPDATA", appData)
	t.Setenv("DOAN_RUNTIME", "")
	got, failure := runtimePath()
	if failure != nil || got != filepath.Join(appData, "doan", "runtime.json") {
		t.Fatalf("runtimePath() = %q, %v", got, failure)
	}
}
