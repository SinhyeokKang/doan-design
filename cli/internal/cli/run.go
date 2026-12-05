package cli

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/check"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

type Context struct {
	WorkSession, WorkProvider string
	AppConversation           bool
	WorkConversation          string // DOAN_CONVERSATION_ID, already checked; it identifies update only inside an app conversation.
	Handoff                   string // DOAN_HANDOFF, already checked; empty outside an app conversation that may hand off.
	Session                   *sessionRecording
	Start                     string
	Home                      string
	Terminal                  bool
	Prompt                    func(string) (string, error)
	Now                       func() time.Time
	Random                    io.Reader
	Input                     io.Reader
	// RuntimePath and Dial reach the app; Run fills them so bodies never read the environment or open sockets.
	RuntimePath string
	Dial        func(socket string, deadline time.Time) (net.Conn, error)
	// RuntimeExplicit, Executable, Launch and Sleep let only onboarding start (in the background) and open (in front) open the app this CLI is bundled in.
	RuntimeExplicit bool
	Executable      func() (string, error)
	Launch          func(bundle string, background bool) error
	Sleep           func(time.Duration)
	// Git finds and runs git for init and config --git-init; Run fills it from the environment.
	Git repo.GitHost
}
type Outcome struct {
	Result any
	Exit   int
	// Text is what a person sees on success without --json; the JSON result is unchanged.
	Text string
	// Checked is set by a check given paths: the canvases it read, for the text summary line.
	Checked *int
}
type Flags struct {
	SourceFolder          string
	SourceRemote          string
	SourceName            string
	AddSource             string
	RemoveSource          string
	ClearSource           bool
	Storage               string
	JSON                  bool
	Below                 bool
	Repo, TokenCSS        string
	TokenCSSSet           bool
	ClearTokenCSS         bool
	AddServe, RemoveServe []string
	// Frames keeps every --frame so a repeated one is an error rather than the last one winning.
	Frames []string
	Note   string
	// Message is handoff's and send's --message; Given tells an empty one from an absent one.
	Message string

	Session, Operation, Provider, Request, Path, URL, Destination, Inspection string
	DoanFolder                                                                string
	SpendCopilotRequest, Initialize                                           bool
	Output                                                                    string
	Force                                                                     bool
	// Prototype makes open play and export write the --frame alone, as in the prototype window.
	Prototype bool
	// Elements keeps every --element, as Frames does; WebP makes export write the --frame or --element as an image.
	Elements         []string
	WebP             bool
	Viewport, DX, DY string
	Render           bool
	// GitInit lets init and config --storage local create a Git repository in a folder that belongs to none.
	GitInit bool
	// Given tells an empty flag value from an absent flag.
	Given map[string]bool
}

var Version = "dev"

const usage = `Usage: doan <command> [--repo <path>] [--json]
  init [--token-css <path>] [--storage local|repo] [--git-init] [--source-folder <path> [--source-remote <owner/repo>]]
  config [--storage local|repo] [--git-init] [--token-css <path> | --clear-token-css] [--add-serve <path>]... [--remove-serve <path>]... [--add-source <path> [--source-remote <owner/repo>] [--source-name <name>] | --source-folder <path> [--source-remote <owner/repo> | --source-name <name>] | --remove-source <name|owner/repo> | --clear-source]
  ls
  check [<path>...]
  active
  work start <canvas path>
  work update <canvas path> [--frame <id>] [--note <text>]
  work done [<canvas path>...]
  open <canvas path> [--frame <id> [--prototype]]
  handoff <canvas path> --message <text|->
      (Doan app conversations only)
  send <canvas path> --message <text|->
      (Doan app conversations only)
  remove
      (removes this project from Doan's list; files stay. Only when the user asks)
  sort <group or folder path> [name|name-desc|edited]
      (Doan's sidebar order; omit the order to read it. Only when the user asks)
  export <canvas path> [--frame <id> (--prototype|--webp) | --element <doan-id> --webp] -o <file> [--force]
      (--webp: needs Doan running; never starts it)
  render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]]
  play open <canvas path> --frame <id> [--viewport <W>x<H>]
  play <session> <action> (see doan play --help)
  onboarding start
  onboarding status --session <id> [--operation <id>]
  onboarding check --session <id> --provider <id> --request <id> [--spend-copilot-request]
  onboarding sign-in --session <id> --provider <id> --request <id>
  onboarding cancel --session <id> --operation <id> --request <id>
      (cancels only a sign_in or project_clone operation; any other kind returns the target unchanged)
  onboarding project inspect --session <id> (--path <absolute> [--url <github-url>] | --url <github-url> [--destination <absolute> [--doan-folder <absolute>]]) --request <id> [--storage local|repo]
  onboarding project select --session <id> --inspection <id> --path <absolute> [--initialize] --request <id> [--storage local|repo]
  onboarding project clone --session <id> --inspection <id> --destination <absolute> [--doan-folder <absolute>] --request <id> [--storage local|repo]
      (--doan-folder uses repo storage, the default. Use the inspected destination and Doan folder after the user agrees to the plan and changes.)
  onboarding complete --session <id> --request <id>
  skill
  design-skill [<id>]
  help
Storage: repo = Include in Git; local = Keep out of Git (this Mac only).
--source-remote: choose a GitHub repository when the source folder has more than one; with --source-folder, the source to relink.
--source-name: a source's folder name under .doan/sources/; with --source-folder, the source to relink.
--git-init: with --storage local or init --source-folder, create a Git repository in a folder outside one; only after the user agrees.
`

// appConversation reports a shell inside a Doan app conversation, whose agent cannot use onboarding or remove projects
// (PRODUCT §3 'Resume and permissions'). Refusing before dialling says so; the app's bad_token would read as not running.
func appConversation() bool { return os.Getenv("DOAN_APP_CONVERSATION") == "1" }

// conversationRefused names the app-conversation tool that opens the person's screen for the command, with a fallback
// for a conversation that lacks it; CLI messages never name the protocol behind the tools.
func conversationRefused(command, sub string) *Error {
	var steps []string
	switch {
	case command == "remove":
		steps = []string{"If this conversation has the `doan_remove_project` tool, use it: the user confirms the removal in Doan", "Otherwise, ask the user to choose Remove from Doan in the project menu, or to run `doan remove` in a terminal"}
	case sub == "project":
		steps = []string{"If this conversation has the `doan_open_add_projects` tool, use it: the user chooses the project in Doan", "Otherwise, ask the user to add it with File > Add Projects… in Doan"}
	case sub == "check" || sub == "sign-in":
		steps = []string{"If this conversation has the `doan_request_connection` tool, use it: the user finishes the connection in Doan", "Otherwise, ask the user to connect the agent in Doan's Settings > Agents"}
	default:
		steps = []string{"Ask the user to run `doan " + command + "` in a terminal, outside Doan's conversations"}
	}
	return &Error{Code: "conversation_refused", Message: "`doan " + command + "` cannot run from a Doan app conversation", NextSteps: steps}
}
func internal(err error) *Error { return &Error{Code: "internal_error", Message: err.Error()} }
func usageError(message string) *Error {
	return &Error{Code: "usage_error", Message: message, NextSteps: []string{"Run `doan help`"}}
}
func repository(ctx Context, f Flags) (repo.Repository, *Error) {
	r, failure, _ := findRepository(ctx, f)
	return r, failure
}

// findRepository also returns the existing directory the search started from when no config was found.
func findRepository(ctx Context, f Flags) (repo.Repository, *Error, string) {
	find := repo.Find
	if f.Below {
		find = repo.FindInWorktree
	}
	r, e := find(ctx.Start, f.Repo)
	if e != nil {
		var re *repo.Error
		if errors.As(e, &re) {
			return r, &Error{Code: re.Code, Message: re.Message, Config: re.Config, NextSteps: []string{"Check --repo and .doan/config.json; run `doan init` to initialize a directory"}}, re.Searched
		}
		return r, internal(e), ""
	}
	return r, nil, ""
}

// runtimePath is resolved only for active, work, open, handoff, send, remove, sort and onboarding, so a bad DOAN_RUNTIME cannot break file-only commands.
// An e2e or dev app started with --user-data-dir writes runtime.json there, and this variable points the CLI at it.
func runtimePath() (string, *Error) {
	if p := os.Getenv("DOAN_RUNTIME"); p != "" {
		if !filepath.IsAbs(p) {
			return "", usageError("DOAN_RUNTIME must be an absolute path")
		}
		return p, nil
	}
	home, e := os.UserHomeDir()
	if e != nil {
		return "", internal(e)
	}
	return filepath.Join(home, "Library", "Application Support", "doan", "runtime.json"), nil
}

// onboardingRuntime, also used by open, treats a set but empty DOAN_RUNTIME as
// explicit, so it never opens the default app; active keeps reading empty as unset.
func onboardingRuntime() (string, bool, *Error) {
	_, explicit := os.LookupEnv("DOAN_RUNTIME")
	path, failure := runtimePath()
	return path, explicit, failure
}
// Run dispatches public CLI commands and the environment-authenticated private control transport.
func Run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "_control" {
		if len(args) != 1 {
			fmt.Fprintln(stderr, "Doan's internal control connection accepts no arguments.")
			return 2
		}
		return controlProxy(stdin, stdout, stderr, os.Getenv("DOAN_CONTROL_SOCKET"), os.Getenv("DOAN_CONTROL_KEY"))
	}
	fs := flag.NewFlagSet("doan", flag.ContinueOnError)
	var f Flags
	fs.BoolVar(&f.Below, "below", false, "")
	fs.BoolVar(&f.JSON, "json", false, "")
	fs.StringVar(&f.Repo, "repo", "", "")
	fs.StringVar(&f.Storage, "storage", "", "")
	fs.StringVar(&f.TokenCSS, "token-css", "", "")
	fs.StringVar(&f.SourceFolder, "source-folder", "", "")
	fs.StringVar(&f.SourceRemote, "source-remote", "", "")
	fs.StringVar(&f.SourceName, "source-name", "", "")
	fs.StringVar(&f.AddSource, "add-source", "", "")
	fs.StringVar(&f.RemoveSource, "remove-source", "", "")
	fs.BoolVar(&f.ClearSource, "clear-source", false, "")
	fs.BoolVar(&f.ClearTokenCSS, "clear-token-css", false, "")
	fs.Func("add-serve", "", func(s string) error { f.AddServe = append(f.AddServe, s); return nil })
	fs.Func("remove-serve", "", func(s string) error { f.RemoveServe = append(f.RemoveServe, s); return nil })
	fs.Func("frame", "", func(s string) error { f.Frames = append(f.Frames, s); return nil })
	fs.Func("element", "", func(s string) error { f.Elements = append(f.Elements, s); return nil })
	fs.StringVar(&f.Note, "note", "", "")
	fs.StringVar(&f.Message, "message", "", "")
	for name, target := range map[string]*string{"session": &f.Session, "operation": &f.Operation, "provider": &f.Provider, "request": &f.Request, "path": &f.Path, "url": &f.URL, "destination": &f.Destination, "inspection": &f.Inspection, "doan-folder": &f.DoanFolder} {
		fs.StringVar(target, name, "", "")
	}
	fs.BoolVar(&f.SpendCopilotRequest, "spend-copilot-request", false, "")
	fs.BoolVar(&f.Initialize, "initialize", false, "")
	fs.BoolVar(&f.GitInit, "git-init", false, "")
	fs.StringVar(&f.Output, "o", "", "")
	fs.BoolVar(&f.Force, "force", false, "")
	fs.BoolVar(&f.Prototype, "prototype", false, "")
	fs.BoolVar(&f.WebP, "webp", false, "")
	fs.StringVar(&f.Viewport, "viewport", "", "")
	fs.StringVar(&f.DX, "dx", "", "")
	fs.StringVar(&f.DY, "dy", "", "")
	fs.BoolVar(&f.Render, "render", false, "")
	f.Given = map[string]bool{}
	pos, err := SplitArgs(args, fs)
	o := Outcome{}
	var failure *Error
	// Doan's Codex rules name the command as the first argument, so the CLI accepts it only there (ARCHITECTURE §7
	// 'Agent setup'). A help flag runs no command, so `doan --help` still prints usage.
	if len(args) > 1 && strings.HasPrefix(args[0], "-") && !errors.Is(err, flag.ErrHelp) {
		failure = usageError("The command must come first: doan <command> [flags]; put flags and -- after it")
	} else if errors.Is(err, flag.ErrHelp) {
		body := usage
		if len(args) > 0 {
			switch args[0] {
			case "render":
				body = renderHelp
			case "play":
				body = playHelp
			}
		}
		o.Result = map[string]any{"usage": body}
	} else if err != nil {
		if !errors.As(err, &failure) {
			failure = internal(err)
		}
	} else if len(pos) == 0 {
		failure = usageError("A command is required")
	} else {
		cmd := pos[0]
		allowed := map[string]bool{"json": true, "repo": true}
		switch cmd {
		case "ls":
			allowed["below"] = true
		case "config":
			allowed["source-folder"] = true
			allowed["source-remote"] = true
			allowed["source-name"] = true
			allowed["add-source"] = true
			allowed["remove-source"] = true
			allowed["clear-source"] = true
			allowed["storage"] = true
			allowed["git-init"] = true
			allowed["token-css"] = true
			allowed["clear-token-css"] = true
			allowed["add-serve"] = true
			allowed["remove-serve"] = true
		case "init":
			allowed["source-folder"] = true
			allowed["source-remote"] = true
			allowed["storage"] = true
			allowed["git-init"] = true
			allowed["token-css"] = true
		case "open":
			allowed["frame"] = true
			allowed["prototype"] = true
		case "handoff", "send":
			allowed["message"] = true
		case "work":
			if len(pos) > 1 && pos[1] == "update" {
				allowed["frame"] = true
				allowed["note"] = true
			}
		case "render":
			for _, key := range []string{"frame", "element", "prototype", "viewport"} {
				allowed[key] = true
			}
		case "play":
			for _, key := range []string{"frame", "viewport", "dx", "dy", "render"} {
				allowed[key] = true
			}
		case "export":
			allowed["o"] = true
			allowed["force"] = true
			allowed["frame"] = true
			allowed["prototype"] = true
			allowed["element"] = true
			allowed["webp"] = true
		case "onboarding":
			// Onboarding takes absolute paths and never searches for a repository.
			allowed = map[string]bool{"json": true}
			for name := range onboardingFlags {
				allowed[name] = true
			}
		}
		fs.Visit(func(v *flag.Flag) {
			f.Given[v.Name] = true
			if v.Name == "token-css" {
				f.TokenCSSSet = true
			}
			if !allowed[v.Name] {
				failure = usageError("Flag --" + v.Name + " is not supported by " + cmd)
			}
		})
		if failure == nil {
			if cmd == "help" {
				o.Result = map[string]any{"usage": usage}
			} else {
				start, e := os.Getwd()
				if e != nil {
					failure = internal(e)
				} else {
					ctx := Context{Start: start, Now: time.Now, Random: rand.Reader, Dial: func(socket string, deadline time.Time) (net.Conn, error) {
						if e := ownSocket(socket, os.Geteuid()); e != nil {
							return nil, e
						}
						return (&net.Dialer{Deadline: deadline}).Dial("unix", socket)
					}, Executable: os.Executable, Launch: launchBundle, Sleep: time.Sleep}
					if home, err := os.UserHomeDir(); err == nil {
						ctx.Home = home
					}
					if file, ok := stdin.(*os.File); ok {
						ctx.Terminal = isTerminal(file)
					}
					reader := bufio.NewReader(stdin)
					ctx.Prompt = func(q string) (string, error) {
						if _, e := fmt.Fprint(stdout, q+" "); e != nil {
							return "", e
						}
						s, e := reader.ReadString('\n')
						if e != nil && e != io.EOF {
							return "", e
						}
						return strings.TrimSuffix(strings.TrimSuffix(s, "\n"), "\r"), nil
					}
					switch cmd {
					case "init":
						ctx.Git = repo.SystemGitHost(os.Environ())
						o, failure = Init(ctx, f, pos[1:])
					case "config":
						ctx.Git = repo.SystemGitHost(os.Environ())
						o, failure = Config(ctx, f, pos[1:])
					case "ls":
						o, failure = List(ctx, f, pos[1:])
					case "skill":
						o, failure = Skill(ctx, pos[1:])
					case "design-skill":
						o, failure = DesignSkill(pos[1:])
					case "check":
						ctx.Session = sessionFromEnvironment(ctx.Home)
						o, failure = Check(ctx, f, pos[1:])
					case "work":
						ctx.WorkProvider, ctx.WorkSession = workSession(os.Getenv("CLAUDE_CODE_SESSION_ID"), os.Getenv("CODEX_THREAD_ID"), os.Getenv("CODEX_SESSION_ID"))
						ctx.AppConversation = os.Getenv("DOAN_APP_CONVERSATION") == "1"
						ctx.WorkConversation = conversationID(os.Getenv("DOAN_CONVERSATION_ID"))
						if ctx.RuntimePath, failure = runtimePath(); failure == nil || failure.Code == "internal_error" {
							o, failure = Work(ctx, f, pos[1:])
						}
					case "active":
						if ctx.RuntimePath, failure = runtimePath(); failure == nil {
							o, failure = Active(ctx, f, pos[1:])
						}
					case "onboarding":
						if sub := ""; appConversation() {
							if len(pos) > 1 {
								sub = pos[1]
							}
							failure = conversationRefused("onboarding", sub)
						} else if ctx.RuntimePath, ctx.RuntimeExplicit, failure = onboardingRuntime(); failure == nil {
							o, failure = Onboarding(ctx, f, pos[1:])
						}
					case "open":
						if ctx.RuntimePath, ctx.RuntimeExplicit, failure = onboardingRuntime(); failure == nil {
							o, failure = Open(ctx, f, pos[1:])
						}
					case "handoff":
						ctx.Handoff = handoffKey(os.Getenv("DOAN_HANDOFF"))
						ctx.Input = reader
						if ctx.RuntimePath, failure = runtimePath(); failure == nil {
							o, failure = Handoff(ctx, f, pos[1:])
						}
					case "send":
						ctx.Handoff = handoffKey(os.Getenv("DOAN_HANDOFF"))
						ctx.Input = reader
						if ctx.RuntimePath, failure = runtimePath(); failure == nil {
							o, failure = Send(ctx, f, pos[1:])
						}
					case "remove":
						if appConversation() {
							failure = conversationRefused("remove", "")
						} else if ctx.RuntimePath, failure = runtimePath(); failure == nil {
							o, failure = Remove(ctx, f, pos[1:])
						}
					case "sort":
						// An app conversation may sort when the person asks: v9 and v12 take the conversation token.
						if ctx.RuntimePath, failure = runtimePath(); failure == nil {
							o, failure = Sort(ctx, f, pos[1:])
						}
					case "render", "play":
						o, failure = runRenderCheck(ctx, cmd, f, pos[1:])
					case "export":
						// --webp asks the running app; v10 takes a conversation's token, so an app conversation may export too.
						if f.WebP {
							ctx.RuntimePath, failure = runtimePath()
						}
						if failure == nil {
							o, failure = Export(ctx, f, pos[1:])
						}
					default:
						failure = usageError("Unknown command: " + cmd)
					}
				}
			}
		}
	}
	return emit(o, failure, f.JSON, stdout, stderr)
}
func emit(o Outcome, failure *Error, jsonMode bool, stdout, stderr io.Writer) int {
	exit := o.Exit
	if failure != nil {
		exit = ExitCode(failure.Code)
	}
	if jsonMode {
		// HTML escaping guards JSON embedded in HTML; stdout is read as JSON, where the six-byte \u003c form of
		// the guide's many `<…>` placeholders only eats into agents' tool output caps.
		encoder := json.NewEncoder(stdout)
		encoder.SetEscapeHTML(false)
		if e := encoder.Encode(Envelope(o.Result, failure)); e != nil {
			return 1
		}
		return exit
	}
	if failure != nil {
		text := "error: " + failure.Message + "\n"
		for _, s := range failure.NextSteps {
			text += s + "\n"
		}
		if _, e := io.WriteString(stderr, EscapeControl(text)); e != nil {
			return 1
		}
		return exit
	}
	if o.Text != "" {
		if _, e := io.WriteString(stdout, EscapeControl(o.Text)+"\n"); e != nil {
			return 1
		}
		return exit
	}
	if m, ok := o.Result.(map[string]any); ok {
		if summary, ok := m["summary"].(check.Summary); ok {
			line := fmt.Sprintf("%d canvases checked\n", summary.Canvases)
			if o.Checked != nil {
				line = fmt.Sprintf("%d canvases in scope (%d checked)\n", summary.Canvases, *o.Checked)
			}
			if _, e := io.WriteString(stdout, line); e != nil {
				return 1
			}
		}
		for _, key := range []string{"usage", "body"} {
			if s, ok := m[key].(string); ok {
				if _, e := io.WriteString(stdout, EscapeControl(s)); e != nil {
					return 1
				}
				return exit
			}
		}
	}
	b, e := json.MarshalIndent(o.Result, "", "  ")
	if e != nil {
		return 1
	}
	if _, e = fmt.Fprintln(stdout, EscapeControl(string(b))); e != nil {
		return 1
	}
	return exit
}
