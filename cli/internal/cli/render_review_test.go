package cli

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/export"
)

func TestRenderRefusesRepoTempBeforePruning(t *testing.T) {
	for _, cmd := range []string{"render", "play"} {
		for _, alias := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/alias=%t", cmd, alias), func(t *testing.T) {
				root, _ := webpProject(t)
				private := t.TempDir()
				tmp := filepath.Join(root, "scratch")
				if e := os.Mkdir(tmp, 0700); e != nil {
					t.Fatal(e)
				}
				if alias {
					p := filepath.Join(private, "alias")
					if e := os.Symlink(tmp, p); e != nil {
						t.Fatal(e)
					}
					tmp = p
				}
				t.Setenv("TMPDIR", tmp)
				t.Setenv("DOAN_RUNTIME", filepath.Join(private, "missing"))
				args := []string{"render", "--repo", root, checkPath, "--frame", "hero"}
				if cmd == "play" {
					args = []string{"play", "session-1", "render"}
				}
				base := filepath.Join(tmp, "doan-render")
				sentinel := filepath.Join(base, "render-aaaaaaaaaaaaaaaa")
				for _, exists := range []bool{false, true} {
					if exists {
						if e := os.MkdirAll(sentinel, 0700); e != nil {
							t.Fatal(e)
						}
						old := time.Now().Add(-2 * time.Hour)
						if e := os.Chtimes(sentinel, old, old); e != nil {
							t.Fatal(e)
						}
					}
					v, n := runCheckCLI(t, args...)
					if n != 1 || !strings.Contains(fmt.Sprint(v["error"]), "temporary") {
						t.Errorf("wanted output location failure, got %d %v", n, v)
					}
					if exists {
						if _, e := os.Stat(sentinel); e != nil {
							t.Fatal(e)
						}
					} else if _, e := os.Stat(base); !os.IsNotExist(e) {
						t.Fatal(e)
					}
				}
			})
		}
	}
}

func TestPlayFailedFollowUpTellsCallerActionSucceeded(t *testing.T) {
	for _, transfer := range []bool{false, true} {
		t.Run(fmt.Sprint(transfer), func(t *testing.T) {
			t.Setenv("TMPDIR", shortTempDir(t))
			app := startRemoveApp(t)
			app.replies <- jobReply
			app.replies <- fixture11(t, "valid/acted")
			app.replies <- jobReply
			exit, code := 5, "result_expired"
			if transfer {
				queueTiles(t, app, true)
				exit, code = 1, "internal_error"
			} else {
				app.replies <- fixture11(t, "valid/refusal-result-expired")
			}
			e := wantCheckError(t, code, exit, "play", "session-1", "type", "input", "hi", "--render")
			if !strings.Contains(fmt.Sprint(e["message"]), "action succeeded") || !strings.Contains(fmt.Sprint(e["nextSteps"]), "doan play session-1 render") {
				t.Fatal(e)
			}
		})
	}
}

func TestPlayCompoundCommandHasOneWaitBudget(t *testing.T) {
	for _, tc := range []struct {
		code     string
		elapsed  time.Duration
		onlyBusy bool
	}{{"render_failed", 65 * time.Second, false}, {"busy", 55 * time.Second, true}} {
		t.Run(tc.code, func(t *testing.T) {
			t.Setenv("TMPDIR", shortTempDir(t))
			start := time.Now()
			now := start
			actPolls, busy, polls := 0, 0, 0
			phase := "act"
			acted := fixture11(t, "valid/acted")
			pending := fixture11(t, "valid/pending")
			expired := fixture11(t, "valid/refusal-result-expired")
			busyReply := fixture11(t, "valid/refusal-busy")
			startRenderApp(t, func(req map[string]any) string {
				switch req["op"] {
				case "play-act":
					return jobReply
				case "play-render":
					phase = "render"
					busy++
					if tc.onlyBusy || busy <= 100 {
						return busyReply
					}
					return jobReply
				case "status":
					if phase == "act" {
						actPolls++
						if actPolls <= 100 {
							return pending
						}
						return acted
					}
					polls++
					if polls <= 100 {
						return pending
					}
					return expired
				}
				return ""
			})
			ctx := Context{Start: t.TempDir(), Now: func() time.Time { return now }, Sleep: func(d time.Duration) { now = now.Add(d) }, Dial: func(path string, deadline time.Time) (net.Conn, error) { return net.Dial("unix", path) }, TempDir: os.TempDir(), RuntimePath: os.Getenv("DOAN_RUNTIME")}
			_, e := runRenderCheck(ctx, "play", Flags{Render: true, Given: map[string]bool{"render": true}}, []string{"s", "click", "button"})
			if e == nil || e.Code != tc.code || now.Sub(start) != tc.elapsed || !strings.Contains(e.Message, "action succeeded") || !strings.Contains(fmt.Sprint(e.NextSteps), "doan play s render") {
				t.Fatalf("elapsed=%v failure=%v", now.Sub(start), e)
			}
		})
	}
}

func TestRenderPreflightUsesBoundedCanvasRead(t *testing.T) {
	// Both commands must size the very file descriptor they read, even when the editor replaces the listed path.
	src, err := os.ReadFile("export_target.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), "os.Stat(") || strings.Contains(string(src), "export.ReadFile(") {
		t.Error("canvas preflight sizes and reads separate file opens")
	}
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", t.TempDir())
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "missing"))
	if err = os.Truncate(filepath.Join(root, checkPath), export.MaxBytes+1); err != nil {
		t.Fatal(err)
	}
	wantCheckError(t, "render_too_large", 2, "render", "--repo", root, checkPath, "--frame", "hero")
	wantCheckError(t, "export_too_large", 2, "export", "--repo", root, checkPath, "-o", filepath.Join(t.TempDir(), "page.html"))
}

func TestPlayFollowUpCannotCaptureClosedSession(t *testing.T) {
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/acted")
	app.replies <- fixture11(t, "valid/refusal-session-not-found")
	e := wantCheckError(t, "session_not_found", 2, "play", "closed-id", "type", "input", "hi", "--render")
	for _, op := range []string{"play-act", "status", "play-render"} {
		takeCheckReq(t, app, op)
	}
	select {
	case extra := <-app.lines:
		t.Fatalf("unexpected request: %s", extra)
	default:
	}
	msg := fmt.Sprint(e["message"])
	if !strings.Contains(msg, "action succeeded") || !strings.Contains(msg, "cannot be captured") {
		t.Error(msg)
	}
	if got := fmt.Sprint(e["nextSteps"]); got != "[Open a new session with doan play open]" {
		t.Error(got)
	}
}
