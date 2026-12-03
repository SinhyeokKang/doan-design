package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// The bootstrap cap covers opening the app and its first runtime publish, not sign-in or clone time.
const bootstrapTimeout = 15 * time.Second
const bootstrapPoll = 250 * time.Millisecond

// bundleID is the appId electron-builder writes into the packaged app's Info.plist.
const bundleID = "design.doan.app"

type onboardingCommand struct {
	op       string
	flags    []string
	required []string
}

var onboardingCommands = map[string]onboardingCommand{
	"start":           {"start", nil, nil},
	"status":          {"status", []string{"session", "operation"}, []string{"session"}},
	"check":           {"check", []string{"session", "provider", "request", "spend-copilot-request"}, []string{"session", "provider", "request"}},
	"sign-in":         {"sign_in", []string{"session", "provider", "request"}, []string{"session", "provider", "request"}},
	"cancel":          {"cancel", []string{"session", "operation", "request"}, []string{"session", "operation", "request"}},
	"project inspect": {"project_inspect", []string{"session", "path", "url", "destination", "request", "storage", "doan-folder"}, []string{"session", "request"}},
	"project select":  {"project_select", []string{"session", "inspection", "path", "initialize", "request", "storage"}, []string{"session", "inspection", "path", "request"}},
	"project clone":   {"project_clone", []string{"session", "inspection", "destination", "request", "storage", "doan-folder"}, []string{"session", "inspection", "destination", "request"}},
	"complete":        {"complete", []string{"session", "request"}, []string{"session", "request"}},
}

// onboardingFlags lists every onboarding flag with its socket field; Run accepts only these for onboarding.
var onboardingFlags = map[string]string{
	"session": "sessionId", "operation": "operationId", "provider": "provider", "request": "requestId",
	"path": "path", "url": "url", "destination": "destination", "inspection": "inspectionId",
	"storage": "storage", "spend-copilot-request": "spendCopilotRequest", "initialize": "initialize",
	"doan-folder": "doanFolder",
}

// The operation-starting ops whose own failed or cancelled operation fails the command;
// cancel reports its target and status reports operations as data.
var operationOps = map[string]bool{"check": true, "sign_in": true, "project_inspect": true, "project_select": true, "project_clone": true, "complete": true}

// unreachableSteps is the recovery order when no app answers; a sandbox can deny the socket even while the app is running.
// command is the retry command, already in backticks.
func unreachableSteps(command string) []string {
	return []string{
		"Ask the user to open Doan, then run " + command + " again",
		"If Doan is open, a sandbox may block this shell from its socket: run `doan` outside the sandbox or request approval; Codex sessions started after Doan opens may run `doan` by name outside the sandbox; restart earlier sessions",
		"If it still fails with Doan open, ask the user to open Doan from Applications and check Settings… > About",
	}
}

func onboardingFailure(code, message string) *Error {
	unreachable := unreachableSteps("`doan onboarding start`")
	steps := map[string][]string{
		"app_not_running":       unreachable,
		"app_launch_failed":     unreachable,
		"app_protocol_mismatch": {"Ask the user to update Doan and the doan CLI to matching versions"},
		"session_stale":         {"Doan restarted; run `doan onboarding start` and use the new sessionId"},
		"operation_not_found":   {"Run `doan onboarding status` to list this session's operations"},
		"request_conflict":      {"Use a new --request id for other arguments; reuse an id only to resend the same request"},
		"busy":                  {"Wait for the running operation (`doan onboarding status`), then send a new --request id"},
		"stop_required":         {"Ask the user to click Doan in the Dock, stop the running conversation there, then retry"},
		"initialize_required":   {"Tell the user the planned changes from inspect; run select again with --initialize once they agree; a request to set up Doan or select a repository is not agreement, only an explicit agreement to Doan adding these files"},
		"no_ready_agent":        {"Sign in to an agent first (`doan onboarding sign-in`)"},
		"local_not_git":         {"Choose Include in Git (--storage repo), or select a Git repository and inspect again"},
		"local_exclude_failed":  {"Ask the user to make the repository Git metadata and exclude file readable and writable, then inspect and retry"},
		"git_missing":           {"Ask the user to install the Command Line Tools (`xcode-select --install`), then retry; when selecting a folder, Include in Git (--storage repo) needs no Git"},
		"cleanup_failed":        {"Tell the user the path in the message; ask them to remove it or keep it, then inspect again"},
		"no_project":            {"Select or clone a project first (`doan onboarding project select` or `clone`)"},
		"inspection_stale": {
			"Run `doan onboarding project inspect` again with a new --request ID and the intended --storage mode and --doan-folder, if used",
			"Retry select or clone with a different new --request ID, the new inspectionId and the inspected storage and folders after the user agrees to the plan",
		},
	}[code]
	return &Error{Code: code, Message: message, NextSteps: steps}
}

func Onboarding(ctx Context, f Flags, args []string) (Outcome, *Error) {
	if len(args) == 0 {
		return Outcome{}, usageError("Expected onboarding start, status, check, sign-in, cancel, project inspect|select|clone, or complete")
	}
	name, rest := args[0], args[1:]
	if name == "project" {
		if len(rest) == 0 {
			return Outcome{}, usageError("Expected onboarding project inspect, select, or clone")
		}
		name, rest = "project "+rest[0], rest[1:]
	}
	cmd, ok := onboardingCommands[name]
	if !ok {
		return Outcome{}, usageError("Unknown onboarding command: " + name)
	}
	if len(rest) != 0 {
		return Outcome{}, usageError("onboarding " + name + " takes no positional arguments")
	}
	request, failure := onboardingRequest(name, cmd, f)
	if failure != nil {
		return Outcome{}, failure
	}
	var reply map[string]any
	if cmd.op == "start" {
		reply, failure = onboardingStart(ctx, request)
	} else {
		reply, failure = callProjectAware(ctx, request)
	}
	if failure != nil {
		return Outcome{}, failure
	}
	if failure := collectRootPages(ctx, request, reply); failure != nil {
		return Outcome{}, failure
	}
	if !f.JSON {
		formatTerminalRoots(reply)
	}
	return Outcome{Result: reply["result"]}, nil
}

func onboardingRequest(name string, cmd onboardingCommand, f Flags) (map[string]any, *Error) {
	if failure := validateStorage(f); failure != nil {
		return nil, failure
	}
	for flag := range f.Given {
		if flag == "json" {
			continue
		}
		known := false
		for _, a := range cmd.flags {
			known = known || a == flag
		}
		if !known {
			return nil, usageError("Flag --" + flag + " is not supported by onboarding " + name)
		}
	}
	for _, flag := range cmd.required {
		if !f.Given[flag] {
			return nil, usageError("onboarding " + name + " requires --" + flag)
		}
	}
	values := map[string]string{
		"session": f.Session, "operation": f.Operation, "provider": f.Provider, "request": f.Request,
		"storage": f.Storage, "path": f.Path, "url": f.URL, "destination": f.Destination, "inspection": f.Inspection,
		"doan-folder": f.DoanFolder,
	}
	request := map[string]any{"v": 2, "op": cmd.op}
	for _, flag := range cmd.flags {
		if !f.Given[flag] {
			continue
		}
		switch flag {
		case "spend-copilot-request":
			if f.SpendCopilotRequest {
				request[onboardingFlags[flag]] = true
			}
		case "initialize":
			if f.Initialize {
				request[onboardingFlags[flag]] = true
			}
		case "path", "destination", "doan-folder":
			// Relative paths would resolve against a working directory the app cannot see.
			if !filepath.IsAbs(values[flag]) {
				return nil, usageError("--" + flag + " must be an absolute path")
			}
			request[onboardingFlags[flag]] = values[flag]
		default:
			request[onboardingFlags[flag]] = values[flag]
		}
	}
	if cmd.op == "project_inspect" {
		// --url with --path names the repository the chosen folder must belong to; the app checks its remotes.
		if !f.Given["path"] && !f.Given["url"] {
			return nil, usageError("onboarding project inspect takes --path, --url, or both")
		}
		if f.Given["destination"] && (!f.Given["url"] || f.Given["path"]) {
			return nil, usageError("--destination goes only with --url, without --path")
		}
		if f.Given["doan-folder"] && !f.Given["destination"] {
			return nil, usageError("--doan-folder on inspect requires --url and --destination")
		}
	}
	if f.Given["doan-folder"] && f.Storage == "local" {
		return nil, usageError("--doan-folder requires repo storage")
	}
	if cmd.op == "check" && f.Provider == "copilot" && !f.SpendCopilotRequest {
		return nil, usageError("A Copilot check spends one model request; add --spend-copilot-request only when the user agreed")
	}
	if !f.Given["doan-folder"] {
		switch cmd.op {
		case "status", "project_inspect", "project_select", "project_clone":
			request["includeRoots"] = true
		}
	}
	probe := map[string]any{"token": ""}
	for k, v := range request {
		probe[k] = v
	}
	if formats.ValidateOnboardingRequest(probe) != nil {
		return nil, usageError("Invalid onboarding arguments: ids use letters, digits, _ and - (at most 128), and --provider is claude, codex, grok, antigravity or copilot")
	}
	return request, nil
}

// bootstrap opens the app this CLI is bundled in once, only on a launchable failure (no app listening), and retries
// until the bootstrap cap. A not_ready app is still starting: it is asked again within the cap, with no launch.
func bootstrap(ctx Context, background bool, fail func(code, message string) *Error, attempt func(deadline time.Time) (map[string]any, *Error, bool)) (map[string]any, *Error) {
	reply, failure, launchable := attempt(ctx.Now().Add(activeTimeout))
	if failure == nil {
		return reply, nil
	}
	launched := false
	// stillStarting is set once the app answered not_ready: it is running, so a later slow answer is a slow app.
	var stillStarting *Error
	deadline := ctx.Now().Add(bootstrapTimeout)
	if failure.Code == "not_ready" {
		stillStarting = failure
	} else {
		// An explicit DOAN_RUNTIME names a specific app (dev, e2e, eval); opening the default one would answer for another.
		if !launchable || ctx.RuntimeExplicit {
			return reply, failure
		}
		bundle, ok := ownBundle(ctx.Executable)
		if !ok {
			return nil, fail("app_not_running", "Doan is not running, and this doan CLI is not inside a Doan app to open")
		}
		if ctx.Launch(bundle, background) != nil {
			return nil, fail("app_launch_failed", "Could not open Doan")
		}
		launched = true
	}
	for {
		ctx.Sleep(bootstrapPoll)
		// Not clipped to the cap: the app acts on any request it reads, so a cut-short read would report a failure for
		// a canvas the app then opens.
		reply, failure, launchable = attempt(ctx.Now().Add(activeTimeout))
		if failure == nil {
			return reply, nil
		}
		if failure.Code == "not_ready" {
			stillStarting = failure
		}
		// While a launched app starts, a missing runtime, a refused socket or a slow first answer all mean "not yet".
		// An app that already said not_ready is running: only a vanished runtime or token (launchable) ends the wait.
		notYet := failure.Code == "not_ready" ||
			(failure.Code == "app_not_running" && (launched || (stillStarting != nil && !launchable)))
		if !notYet {
			return nil, failure
		}
		if !ctx.Now().Before(deadline) {
			if launched {
				return nil, fail("app_launch_failed", "Doan did not become ready within 15 seconds")
			}
			return nil, stillStarting
		}
	}
}

// onboardingStart is the only onboarding path that may open the app, and only the bundle this CLI belongs to.
func onboardingStart(ctx Context, request map[string]any) (map[string]any, *Error) {
	return bootstrap(ctx, true, onboardingFailure, func(deadline time.Time) (map[string]any, *Error, bool) {
		return callOnboarding(ctx, request, deadline)
	})
}

// callOnboarding sends one v2 request and returns the validated reply. launchable
// reports a failure that means no app is listening, which only start may act on.
func callOnboarding(ctx Context, request map[string]any, deadline time.Time) (map[string]any, *Error, bool) {
	answer, token, failure, launchable := exchange(ctx, request, deadline, onboardingFailure)
	if failure != nil {
		return nil, failure, launchable
	}
	return readOnboardingReply(answer, request["op"].(string), token, ctx.RuntimePath)
}

// exchange sends one request line to the app named by the runtime file and returns its one reply line with the
// token it was sent under. fail builds the command's own app failures, so each command's nextSteps name itself.
func exchange(ctx Context, request map[string]any, deadline time.Time, fail func(code, message string) *Error) (line []byte, token string, failure *Error, launchable bool) {
	if _, e := os.Stat(ctx.RuntimePath); errors.Is(e, fs.ErrNotExist) {
		return nil, "", fail("app_not_running", "Doan is not running"), true
	}
	data, ok := readRuntimeBytes(ctx.RuntimePath)
	if !ok {
		return nil, "", fail("app_not_running", "Cannot read the Doan runtime file"), false
	}
	rt, code := readRuntime(data)
	if code == "app_protocol_mismatch" {
		return nil, "", fail(code, "The Doan runtime file has another protocol version"), false
	} else if code != "" {
		// Doan rewrites the file when it starts, so a damaged one is no sign of a running app.
		return nil, "", fail(code, "The Doan runtime file is not valid"), true
	}
	conn, e := ctx.Dial(rt.Socket, deadline)
	if e != nil {
		// A left-over runtime file points at a removed or unbound socket; a denied one may be a sandbox around a running app.
		gone := errors.Is(e, syscall.ENOENT) || errors.Is(e, syscall.ECONNREFUSED)
		return nil, "", fail("app_not_running", "Cannot connect to Doan"), gone
	}
	defer conn.Close()
	if e := conn.SetDeadline(deadline); e != nil {
		return nil, "", internal(e), false
	}
	wire := map[string]any{"token": rt.Token}
	for k, v := range request {
		wire[k] = v
	}
	encoded, e := json.Marshal(wire)
	if e != nil {
		return nil, "", internal(e), false
	}
	if _, e := conn.Write(append(encoded, '\n')); e != nil {
		return nil, "", fail("app_not_running", "Cannot send to Doan"), false
	}
	line, failure = readLine(conn)
	if failure != nil {
		return nil, "", failure, false
	}
	return line, rt.Token, nil, false
}

// withoutSecrets replaces any message naming a secret and reports false when
// a structured value does: only messages are free text the app composes.
func withoutSecrets(value any, secrets []string) bool {
	named := func(s string) bool {
		for _, secret := range secrets {
			if secret != "" && strings.Contains(s, secret) {
				return true
			}
		}
		return false
	}
	switch v := value.(type) {
	case map[string]any:
		for k, item := range v {
			if s, ok := item.(string); ok && k == "message" && named(s) {
				v[k] = "Doan sent a message that cannot be shown"
			} else if !withoutSecrets(item, secrets) {
				return false
			}
		}
	case []any:
		for _, item := range v {
			if !withoutSecrets(item, secrets) {
				return false
			}
		}
	case string:
		return !named(v)
	}
	return true
}

// readOnboardingReply keeps the token and runtime.json path (which holds it)
// out of every result and error, failed operations reported as data included.
func readOnboardingReply(line []byte, op, token, runtimePath string) (map[string]any, *Error, bool) {
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var value any
	var extra any
	if decoder.Decode(&value) != nil || decoder.Decode(&extra) != io.EOF {
		return nil, internal(errors.New("Doan sent a response that is not one JSON value")), false
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return nil, internal(errors.New("Doan sent a response that is not a JSON object")), false
	}
	// Any numeric v other than 2, including an older app's v1 bad_request, is another protocol.
	if n, ok := obj["v"].(json.Number); ok {
		if v, e := n.Float64(); e != nil || v != 2 {
			return nil, onboardingFailure("app_protocol_mismatch", "Doan answered with another protocol version"), false
		}
		obj["v"] = float64(2)
	}
	if formats.ValidateOnboardingResponse(obj) != nil {
		return nil, internal(errors.New("Doan sent a response that does not match app-socket v2")), false
	}
	// The app writes messages without secrets; what this CLI itself holds is still never echoed.
	if !withoutSecrets(obj, []string{token, runtimePath}) {
		return nil, internal(errors.New("Doan sent a response that names its runtime token or file")), false
	}
	failed := func(code string, e map[string]any) (map[string]any, *Error, bool) {
		return nil, onboardingFailure(code, e["message"].(string)), false
	}
	if obj["ok"] == false {
		e := obj["error"].(map[string]any)
		switch code := e["code"].(string); code {
		case "bad_token":
			// The runtime file outlived the app that wrote it; a new app has another token. A conversation's CLI refuses
			// onboarding before dialling (conversation_refused), so a refusal here reads as a stale runtime file.
			return nil, onboardingFailure("app_not_running", "Doan rejected the token in its runtime file"), true
		case "bad_request":
			if e["message"] == "The request is not an app-socket v2 request." {
				return nil, malformedOnboardingRequest, false
			}
			return nil, internal(errors.New("Doan rejected the request as malformed")), false
		default:
			return failed(code, e)
		}
	}
	if obj["op"] != op {
		return nil, internal(errors.New("Doan answered another operation")), false
	}
	if operationOps[op] {
		operation := obj["result"].(map[string]any)["operation"].(map[string]any)
		switch operation["state"] {
		case "failed":
			e := operation["error"].(map[string]any)
			return failed(e["code"].(string), e)
		case "cancelled":
			return nil, onboardingFailure("cancelled", "The operation was cancelled"), false
		}
	}
	return obj, nil, false
}

// ownBundle finds the Doan app containing this CLI by layout, Info.plist bundle id and contained executable. It is membership,
// not authenticity (no signature is checked); no argument or environment can point it elsewhere.
func ownBundle(executable func() (string, error)) (string, bool) {
	if executable == nil {
		return "", false
	}
	path, e := executable()
	if e != nil {
		return "", false
	}
	real, e := filepath.EvalSymlinks(path)
	if e != nil {
		return "", false
	}
	bin := filepath.Dir(real)
	resources := filepath.Dir(bin)
	contents := filepath.Dir(resources)
	bundle := filepath.Dir(contents)
	if filepath.Base(real) != "doan" || filepath.Base(bin) != "bin" || filepath.Base(resources) != "Resources" || filepath.Base(contents) != "Contents" || filepath.Ext(bundle) != ".app" {
		return "", false
	}
	info, e := os.Lstat(filepath.Join(contents, "Info.plist"))
	if e != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return "", false
	}
	data, e := os.ReadFile(filepath.Join(contents, "Info.plist"))
	if e != nil {
		return "", false
	}
	keys := plistStrings(data)
	name := keys["CFBundleExecutable"]
	if keys["CFBundleIdentifier"] != bundleID || name == "" || strings.Contains(name, "/") {
		return "", false
	}
	// bundle is canonical, so any link on the way (MacOS directory or the
	// executable) shows up as a different resolved path and is refused.
	app := filepath.Join(contents, "MacOS", name)
	if resolved, e := filepath.EvalSymlinks(app); e != nil || resolved != app {
		return "", false
	}
	info, e = os.Lstat(app)
	if e != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o111 == 0 {
		return "", false
	}
	return bundle, true
}

// plistStrings reads the top-level string values of an XML property list; a binary one yields nothing.
func plistStrings(data []byte) map[string]string {
	out := map[string]string{}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	depth, key := 0, ""
	for {
		token, e := decoder.Token()
		if e != nil {
			return out
		}
		switch t := token.(type) {
		case xml.StartElement:
			depth++
			if depth != 3 {
				continue
			}
			var text string
			if t.Name.Local == "key" || t.Name.Local == "string" {
				if decoder.DecodeElement(&text, &t) != nil {
					return out
				}
			} else if decoder.Skip() != nil {
				return out
			}
			depth--
			if t.Name.Local == "key" {
				key = text
				continue
			}
			if t.Name.Local == "string" && key != "" {
				out[key] = text
			}
			key = ""
		case xml.EndElement:
			depth--
		}
	}
}

// backgroundLaunchFlag tells the app it was opened behind the app in use; the app reads the same string.
const backgroundLaunchFlag = "--doan-launch=background"

// launchArgs builds the /usr/bin/open arguments. -g keeps LaunchServices from activating the app, and --args reaches
// the app only when it starts fresh, which is the only time bootstrap launches it.
func launchArgs(bundle string, background bool) []string {
	if background {
		return []string{"-g", bundle, "--args", backgroundLaunchFlag}
	}
	return []string{bundle}
}

// launchEnv is the only environment open gets: open hands its own to a newly launched app, so the caller's would give it
// that terminal's agent profile (CLAUDE_CONFIG_DIR, CODEX_HOME) and hooks. It keeps what launchd also has, with a fixed PATH.
func launchEnv(getenv func(string) string) []string {
	env := []string{"PATH=/usr/bin:/bin:/usr/sbin:/sbin"}
	for _, key := range []string{"HOME", "USER", "LOGNAME", "TMPDIR"} {
		if v := getenv(key); v != "" {
			env = append(env, key+"="+v)
		}
	}
	return env
}

// launchCommand builds the /usr/bin/open command that starts the app in front or behind (see launchArgs).
func launchCommand(ctx context.Context, bundle string, background bool) *exec.Cmd {
	cmd := exec.CommandContext(ctx, "/usr/bin/open", launchArgs(bundle, background)...)
	cmd.Env = launchEnv(os.Getenv)
	return cmd
}

// launchBundle opens the app through LaunchServices without this shell's environment. Foreground brings it to the
// front; background leaves the app in use in front.
func launchBundle(bundle string, background bool) error {
	if runtime.GOOS != "darwin" {
		return errors.New("opening Doan is supported only on macOS")
	}
	ctx, cancel := context.WithTimeout(context.Background(), bootstrapTimeout)
	defer cancel()
	return launchCommand(ctx, bundle, background).Run()
}

var shellSafe = regexp.MustCompile(`^[A-Za-z0-9_./@%+=:,-]+$`)

// shellQuote quotes a path for copy-paste into sh or zsh.
func shellQuote(s string) string {
	if shellSafe.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
