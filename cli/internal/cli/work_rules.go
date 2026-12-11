package cli

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// canvasPathRule is the canvas list's rule (repo.canvasWalk) as the socket schemas write it: a lower-case .html at any
// depth below dirs, with no empty segment or one starting with a dot. A test holds both to the schemas and the list.
func canvasPathRule(dirs string) *regexp.Regexp {
	return regexp.MustCompile(`^\.doan/` + dirs + `/([^/.][^/]*/)*[^/.][^/]*\.html$`)
}

var workCanvasPath = canvasPathRule(`(canvases|ds)`)

// workPathError is the refusal of a path outside workCanvasPath, for work, open and open --prototype alike.
func workPathError(path string) string {
	return "Expected a lower-case .html canvas in .doan/canvases/ or .doan/ds/, or a subfolder of either, with no file or folder name starting with a dot: " + path
}

// typedBelowCanvasDir is false for an empty, `.` or `..` segment typed below a canvas directory: Join would clean it into
// a path the socket schemas and links refuse in that spelling. Segments above it (`./.doan/…`, a root alias) stay cleaned.
func typedBelowCanvasDir(path string) bool {
	slashed := "/" + filepath.ToSlash(path)
	start := -1
	for _, dir := range []string{"/.doan/canvases/", "/.doan/ds/"} {
		if i := strings.LastIndex(slashed, dir); i >= 0 && i+len(dir) > start {
			start = i + len(dir)
		}
	}
	if start < 0 {
		return true
	}
	for _, segment := range strings.Split(slashed[start:], "/") {
		if segment == "" || segment == "." || segment == ".." {
			return false
		}
	}
	return true
}

func workTarget(root, path string) (string, error) {
	if path == "" {
		return "", fmt.Errorf("expected a canvas path")
	}
	if !typedBelowCanvasDir(path) {
		return "", fmt.Errorf("%s", workPathError(path))
	}
	candidate := path
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(root, candidate)
	} else {
		// Rebase only the root alias here so canvas-directory spelling
		// still passes the lexical check before any in-repo links are followed.
		suffix, err := belowRoot(root, candidate)
		if err != nil {
			return "", err
		}
		if suffix != "" {
			candidate = filepath.Join(root, suffix)
		}
	}
	relative, err := filepath.Rel(root, candidate)
	if err != nil {
		return "", err
	}
	if !workCanvasPath.MatchString(filepath.ToSlash(relative)) {
		return "", fmt.Errorf("%s", workPathError(path))
	}
	// Resolve the nearest existing ancestor before appending missing components;
	// a dangling symlink must not be mistaken for a not-yet-created canvas.
	ancestor := candidate
	missing := []string{}
	for {
		info, e := os.Lstat(ancestor)
		if e == nil {
			if len(missing) == 0 && info.IsDir() {
				return "", fmt.Errorf("canvas is a directory: %s", path)
			}
			break
		}
		if !os.IsNotExist(e) {
			return "", e
		}
		missing = append(missing, filepath.Base(ancestor))
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", e
		}
		ancestor = parent
	}
	ancestorRel, err := filepath.Rel(root, ancestor)
	if err != nil {
		return "", err
	}
	state, resolved, err := repo.Resolve(root, root, ancestorRel)
	if err != nil {
		return "", err
	}
	if state != repo.Inside {
		return "", fmt.Errorf("canvas path cannot be resolved inside the repository: %s", path)
	}
	info, err := os.Stat(filepath.Join(root, resolved))
	if err != nil {
		return "", err
	}
	if (len(missing) > 0 && !info.IsDir()) || (len(missing) == 0 && !info.Mode().IsRegular()) {
		return "", fmt.Errorf("expected a regular canvas file or directory parent: %s", path)
	}
	for i := len(missing) - 1; i >= 0; i-- {
		resolved = filepath.Join(resolved, missing[i])
	}
	resolved = filepath.ToSlash(resolved)
	if !workCanvasPath.MatchString(resolved) {
		return "", fmt.Errorf("resolved path is outside the canvas directories: %s", path)
	}
	return resolved, nil
}

// belowRoot is abs relative to its nearest ancestor that is the root directory, or "". It compares file identity, since abs
// may spell the root through a link or in another case or Unicode form (a shell's logical $PWD); the rest stays lexical.
func belowRoot(root, abs string) (string, error) {
	rootInfo, err := os.Stat(root)
	if err != nil {
		return "", err
	}
	// Cleaned first so every ancestor is a prefix of abs and the result never climbs out with "..".
	abs = filepath.Clean(abs)
	for ancestor := abs; ; ancestor = filepath.Dir(ancestor) {
		if info, err := os.Stat(ancestor); err == nil && os.SameFile(info, rootInfo) {
			return filepath.Rel(ancestor, abs)
		}
		if filepath.Dir(ancestor) == ancestor {
			return "", nil
		}
	}
}

// workSession is the one session identity rule, for work signals.
func workSession(claude, thread, legacy string) (provider, id string) {
	if (claude != "" && (thread != "" || legacy != "")) || (thread != "" && legacy != "" && thread != legacy) {
		return "", ""
	}
	provider, id = "claude", claude
	if id == "" {
		provider, id = "codex", thread
		if id == "" {
			id = legacy
		}
	}
	if id == "" || strings.HasPrefix(id, "-") || strings.ContainsRune(id, 0) {
		return "", ""
	}
	return provider, id
}

// workOther describes another session on the same canvas file. It has no id or handle field by
// design: the app describes other sessions, it does not let agents track them.
type workOther struct {
	Kind     string `json:"kind"`
	Provider string `json:"provider,omitempty"`
	Frame    string `json:"frame,omitempty"`
	Note     string `json:"note,omitempty"`
}

// readWorkResponse reports whether the app accepted the signal and which other sessions it listed.
// others is read only from a reply that passes the v3 schema, so a reply the CLI rejects lists nobody.
func readWorkResponse(line []byte) (bool, []workOther) {
	var value any
	if json.Unmarshal(line, &value) != nil || formats.ValidateWorkResponse(value) != nil || value.(map[string]any)["ok"] != true {
		return false, nil
	}
	var reply struct{ Others []workOther }
	if json.Unmarshal(line, &reply) != nil {
		return false, nil
	}
	return true, reply.Others
}

func canvasLink(root, path string) string {
	encode := func(value string) string { return strings.ReplaceAll(url.QueryEscape(value), "+", "%20") }
	// A Windows root goes as C:/…, the shape the app's deep link reads; cmd's `cd c:\…` gives a lower-case drive.
	if volume := filepath.VolumeName(root); len(volume) == 2 && volume[1] == ':' {
		root = strings.ToUpper(volume) + root[2:]
	}
	return "doan://open?root=" + encode(filepath.ToSlash(root)) + "&canvas=" + encode(path)
}

// workNoteMax and the excluded characters below are the note limits of app-socket.v3.schema.json,
// which the app applies again; a test reads the schema's maxLength. Lengths are code points.
const workNoteMax = 120

// workUpdateArgs checks work update's arguments after run.go parsed the flags. --frame may appear once.
// A note is rejected rather than cut so the agent can resend it and a cut cannot change its meaning.
func workUpdateArgs(positional, frames []string, rawNote string) (path, frame, note string, failure *Error) {
	if len(positional) != 1 {
		return "", "", "", usageError("work update takes one canvas path")
	}
	if len(frames) > 1 {
		return "", "", "", usageError("work update takes one --frame")
	}
	if len(frames) == 1 {
		if frames[0] == "" {
			return "", "", "", usageError("--frame needs a frame id; leave it out when no frame is being edited")
		}
		if failure := checkFrame(frames[0]); failure != nil {
			return "", "", "", failure
		}
		frame = frames[0]
	}
	// Checked before trimming so a trailing newline is an error, not silently dropped.
	for _, r := range rawNote {
		if unicode.IsControl(r) || r == '\u2028' || r == '\u2029' {
			return "", "", "", usageError("--note must be one line without control characters")
		}
	}
	note = strings.TrimSpace(rawNote)
	if utf8.RuneCountInString(note) > workNoteMax {
		return "", "", "", usageError("--note is longer than 120 characters")
	}
	return positional[0], frame, note, nil
}

// workIdentity says who a work signal is from: a terminal session (possibly anonymous) or,
// inside an app conversation, that conversation.
type workIdentity struct {
	provider, session, conversation string
	app                             bool
}

// workRequest builds the v3 request without the token. Inside an app conversation the app already
// tracks the turn, so only update is sent, and only with the conversation id.
func workRequest(action, root, path, frame, note string, id workIdentity) (map[string]any, bool) {
	request := map[string]any{"v": 3, "action": action, "root": root}
	if action != "done" {
		request["path"] = path
	}
	if action == "update" {
		if frame != "" {
			request["frame"] = frame
		}
		if note != "" {
			request["note"] = note
		}
	}
	if id.app {
		if action != "update" || id.conversation == "" {
			return nil, false
		}
		request["conversation"] = id.conversation
		return request, true
	}
	if id.session != "" {
		request["session"] = id.session
		request["provider"] = id.provider
	}
	return request, true
}

// conversationID applies the session id contract to DOAN_CONVERSATION_ID; an invalid id sends nothing.
func conversationID(value string) string {
	if value == "" || strings.HasPrefix(value, "-") || strings.ContainsRune(value, 0) {
		return ""
	}
	return value
}
