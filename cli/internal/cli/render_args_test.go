package cli

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

func runCheckCLI(t *testing.T, args ...string) (map[string]any, int) {
	t.Helper()
	var out, errout bytes.Buffer
	exit := Run(append([]string{args[0], "--json"}, args[1:]...), strings.NewReader(""), &out, &errout)
	var v map[string]any
	if err := json.Unmarshal(out.Bytes(), &v); err != nil || formats.ValidateEnvelope(v) != nil || errout.Len() != 0 {
		t.Fatal(err, out.String(), errout.String())
	}
	return v, exit
}

func wantCheckError(t *testing.T, code string, exit int, args ...string) map[string]any {
	t.Helper()
	v, n := runCheckCLI(t, args...)
	e, _ := v["error"].(map[string]any)
	if n != exit || e["code"] != code {
		t.Fatalf("want %s exit %d; got %d %v", code, exit, n, v)
	}
	return e
}

func TestRenderArgumentBounds(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", t.TempDir())
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "absent"))
	for _, flags := range [][]string{{}, {"--frame", "hero", "--element", "login"}, {"--element", "login", "--prototype"}, {"--frame", "hero", "--viewport", "1x1"}, {"--bad"}} {
		wantCheckError(t, "usage_error", 2, append([]string{"render", "--repo", root, ".doan/canvases/web/home.html"}, flags...)...)
	}
	for _, size := range []string{"0x1", "390x", "x844", "390X844", "8192x1", "1x1", "8191x8191"} {
		code := "usage_error"
		if size == "8192x1" {
			code = "viewport_too_large"
		}
		if size == "1x1" || size == "8191x8191" {
			code = "not_prototype"
		}
		wantCheckError(t, code, 2, "render", "--repo", root, ".doan/canvases/web/home.html", "--frame", "hero", "--prototype", "--viewport", size)
	}
}

func TestPlayArgumentSchemaBounds(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "absent"))
	data, err := os.ReadFile("../../../schema/app-socket.v11.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var s struct {
		Defs map[string]struct {
			Minimum, Maximum, MaxLength int
			Enum                        []string
		} `json:"$defs"`
	}
	if err = json.Unmarshal(data, &s); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(s.Defs["key"].Enum, playKeys) || s.Defs["selector"].MaxLength != playSelectorMax || s.Defs["text"].MaxLength != playTextMax || s.Defs["delta"].Minimum != -playDeltaMax || s.Defs["delta"].Maximum != playDeltaMax || s.Defs["side"].Maximum != viewportSideMax || s.Defs["side"].Minimum != 1 {
		t.Fatal("play limits differ from v11")
	}
	check := func(valid bool, args ...string) {
		t.Helper()
		code, exit := "usage_error", 2
		if valid {
			code, exit = "app_not_running", 3
		}
		wantCheckError(t, code, exit, append([]string{"play", "s"}, args...)...)
	}
	for _, k := range s.Defs["key"].Enum {
		check(true, "key", k)
	}
	check(false, "key", "Command+A")
	for _, d := range []int{s.Defs["delta"].Minimum, s.Defs["delta"].Maximum} {
		check(true, "scroll", "--dx", fmt.Sprint(d), "--dy", "0")
	}
	for _, d := range []int{s.Defs["delta"].Minimum - 1, s.Defs["delta"].Maximum + 1} {
		check(false, "scroll", "--dx", "0", "--dy", fmt.Sprint(d))
	}
	for _, def := range []string{"selector", "text"} {
		n := s.Defs[def].MaxLength
		v := strings.Repeat("한", n)
		args := []string{"click"}
		if def == "text" {
			args = []string{"type", "button"}
		}
		check(true, append(args, v)...)
		check(false, append(args, v+"a")...)
		for _, valid := range []bool{true, false} {
			name := "valid/" + def + "-utf16-limit"
			if !valid {
				name = "invalid/utf16/" + def + "-utf16-over"
			}
			data, err := os.ReadFile("../../../schema/fixtures/app-socket-v11/request/" + name + ".json")
			if err != nil {
				t.Fatal(err)
			}
			var req struct {
				Action struct{ Kind, Selector, Text string }
			}
			if err := json.Unmarshal(data, &req); err != nil {
				t.Fatal(err)
			}
			a := req.Action
			argv := []string{a.Kind, a.Selector}
			if a.Kind == "type" {
				argv = append(argv, a.Text)
			}
			check(valid, argv...)
		}
	}
	check(true, "viewport", fmt.Sprintf("%dx%d", s.Defs["side"].Minimum, s.Defs["side"].Maximum))
	check(true, "hover", "--", "-selector")
	check(false, "type", "button", "-")
	for _, args := range [][]string{{"click"}, {"hover", "a", "b"}, {"type", "x"}, {"key"}, {"scroll", "--dx", "3"}, {"viewport"}, {"render", "x"}, {"close", "--render"}} {
		check(false, args...)
	}
}
