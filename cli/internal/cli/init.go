package cli

import (
	"encoding/json"
	"fmt"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
	"os"
	"path/filepath"
	"sort"
)

// initContextStep points an agent from project setup to design context; doan init itself never runs a preset.
const initContextStep = "Before design work, gather product and design context with the `context` design preset: `doan design-skill context`."

func Init(ctx Context, f Flags, args []string) (Outcome, *Error) {
	return initWithRename(ctx, f, args, os.Rename)
}

// A per-call publisher lets tests fail after attributes are written without timing races.
func initWithRename(ctx Context, f Flags, args []string, rename func(string, string) error) (out Outcome, failure *Error) {
	if failure := validateSourceRemote(f); failure != nil {
		return Outcome{}, failure
	}
	if failure := validateStorage(f); failure != nil {
		return Outcome{}, failure
	}
	if f.GitInit && f.Storage != "local" && f.SourceFolder == "" {
		return Outcome{}, usageError("--git-init needs --storage local or --source-folder")
	}
	if f.SourceFolder != "" && f.Storage == "local" {
		return Outcome{}, usageError("A separate source project uses repo storage")
	}
	if f.Given["source-folder"] && f.SourceFolder == "" {
		return Outcome{}, usageError("--source-folder needs a folder")
	}
	if len(args) != 0 {
		return Outcome{}, usageError("init takes no positional arguments")
	}
	root := ctx.Start
	if f.Repo != "" {
		root = f.Repo
		if !filepath.IsAbs(root) {
			root = filepath.Join(ctx.Start, root)
		}
	}
	root, e := filepath.Abs(root)
	if e != nil {
		return Outcome{}, internal(e)
	}
	root, e = filepath.EvalSymlinks(root)
	if e != nil {
		if repo.IsMissingPath(e) {
			return Outcome{}, usageError("Repository directory does not exist or cannot be resolved")
		}
		return Outcome{}, internal(e)
	}
	st, e := os.Stat(root)
	if e != nil {
		if repo.IsMissingPath(e) {
			return Outcome{}, usageError("Repository directory does not exist or cannot be resolved")
		}
		return Outcome{}, internal(e)
	}
	if !st.IsDir() {
		return Outcome{}, usageError("Repository path must be a directory")
	}
	if info, err := os.Stat(filepath.Join(root, ".doan")); err == nil && info.Mode().IsRegular() {
		return Outcome{}, &Error{Code: "usage_error", Message: ".doan must be a directory", NextSteps: []string{"Remove or rename .doan before running `doan init`"}}
	} else if err != nil && !os.IsNotExist(err) {
		return Outcome{}, internal(err)
	}
	storage := repo.ReadStorage(root, ctx.Home)
	if f.Storage == "repo" && storage.Storage == "local" {
		return Outcome{}, &Error{Code: "usage_error", Message: "Project storage is already local", NextSteps: []string{"Run `doan config --storage repo` to change this project"}}
	}
	result := map[string]any{"initialized": false, "storage": storage.Storage, "repo": root, "created": []string{}, "nextSteps": []string{initContextStep}}
	configPath := filepath.Join(root, ".doan/config.json")
	st, e = os.Stat(configPath)
	if e == nil {
		if !st.Mode().IsRegular() {
			return Outcome{}, &Error{Code: "invalid_config", Message: "Config is not a regular file"}
		}
		b, e := os.ReadFile(configPath)
		if e != nil {
			return Outcome{}, internal(e)
		}
		c, code := repo.ParseConfig(b)
		if code != "" {
			return Outcome{}, &Error{Code: code, Message: "Cannot read config: " + configPath}
		}
		if f.Storage == "local" {
			return Outcome{}, &Error{Code: "usage_error", Message: "Project is already set up; use doan config --storage local", NextSteps: []string{"Run `doan config --storage local` to change this project"}}
		}
		if c.TokenCSS != "" {
			result["tokenCss"] = c.TokenCSS
		}
		if f.SourceFolder != "" {
			var mapping repo.SourceMapping
			var seen repo.SourceMappingFile
			if len(c.Sources) > 1 && f.SourceRemote == "" {
				return Outcome{}, usageError("This project has several sources; relink one with `doan config --source-folder <path> --source-name <name>`")
			}
			mapping, seen, failure = prepareSource(ctx, root, c, f, false)
			if failure != nil {
				return Outcome{}, failure
			}
			var createGit bool
			createGit, failure = gitInitDecision(storage, root, ctx.Home, f)
			if failure != nil {
				return Outcome{}, failure
			}
			if storage.Reason == "not_git" && !createGit {
				return Outcome{}, usageError("A source connection requires a Git repository; ask the user before using --git-init")
			}
			if createGit {
				claimed, gitFailure := initGit(ctx, root)
				if gitFailure != nil {
					return Outcome{}, gitFailure
				}
				defer func() { failure = rollbackGit(claimed, failure) }()
			}
			written, failure := linkSource(root, ctx.Home, sourceUserData(ctx), seen, &c, mapping, "")
			if failure != nil {
				return Outcome{}, failure
			}
			if createGit {
				written = append(written, ".git/")
			}
			sort.Strings(written)
			result["created"] = written
			result["storage"] = repo.ReadStorage(root, ctx.Home).Storage
		}
		return Outcome{Result: result}, nil
	}
	if !os.IsNotExist(e) {
		return Outcome{}, internal(e)
	}
	if f.SourceFolder != "" && storage.Storage == "local" {
		return Outcome{}, usageError("A new separate source project uses repo storage")
	}
	local := f.Storage == "local" || storage.Storage == "local"
	createGit, failure := gitInitDecision(storage, root, ctx.Home, f)
	if failure != nil {
		return Outcome{}, failure
	}
	if !createGit && ((f.Storage != "repo" && storage.Storage == "unknown") || (local && storage.Storage != "local")) {
		if failure := storageFailure(storage); failure != nil {
			return Outcome{}, failure
		}
	}
	if !local {
		if info, err := os.Stat(filepath.Join(root, ".gitattributes")); err == nil && info.IsDir() {
			return Outcome{}, &Error{Code: "usage_error", Message: ".gitattributes must be a regular file", NextSteps: []string{"Remove or rename .gitattributes before running `doan init`"}}
		} else if err != nil && !os.IsNotExist(err) {
			return Outcome{}, &Error{Code: "internal_error", Message: "Cannot read .gitattributes for repo storage", NextSteps: []string{"Make .gitattributes readable inside the repository, then retry"}}
		}
	}
	token := f.TokenCSS
	if !f.TokenCSSSet && token == "" && ctx.Terminal && !f.JSON {
		if ctx.Prompt == nil {
			return Outcome{}, internal(fmt.Errorf("missing prompt function"))
		}
		token, e = ctx.Prompt("Token CSS path (empty for none):")
		if e != nil {
			return Outcome{}, internal(e)
		}
	}
	config := repo.Config{V: 1}
	var sourceMapping *repo.SourceMapping
	if f.SourceFolder != "" {
		mapping, _, failure := prepareSource(ctx, root, config, f, false)
		if failure != nil {
			return Outcome{}, failure
		}
		if storage.Reason == "not_git" && !createGit {
			return Outcome{}, usageError("A source connection requires a Git repository; ask the user before using --git-init")
		}
		sourceMapping = &mapping
		config.V = 2
		config.Sources = []repo.Source{{Remote: mapping.Remote}}
	}
	var sources []*repo.SourceInfo
	if sourceMapping != nil {
		sources = []*repo.SourceInfo{{Remote: sourceMapping.Remote, Path: sourceMapping.Path, State: "mapped"}}
	}
	resolver := repo.NewSourceResolver(root, sources)
	if token != "" || f.TokenCSSSet {
		if filepath.IsAbs(token) {
			state, relative, err := repo.InsideRelative(root, token)
			if err != nil {
				return Outcome{}, internal(err)
			}
			if state != repo.Inside {
				return Outcome{}, usageError("Token CSS must be a file inside the repository")
			}
			token = relative
		}
		config.TokenCSS = filepath.ToSlash(filepath.Clean(token))
		b, e := json.Marshal(config)
		if e != nil {
			return Outcome{}, internal(e)
		}
		_, code := repo.ParseConfig(b)
		state, p, e := resolver.Resolve(root, token)
		if e != nil {
			return Outcome{}, internal(e)
		}
		if code != "" || token == "" || state != repo.Inside {
			return Outcome{}, usageError("Token CSS must be a file inside the repository")
		}
		st, e := os.Stat(resolver.FilePath(p))
		if e != nil {
			return Outcome{}, internal(e)
		}
		if !st.Mode().IsRegular() {
			return Outcome{}, usageError("Token CSS must be a regular file")
		}
		config.TokenCSS = p
		result["tokenCss"] = config.TokenCSS
	}
	// Initialization must not follow output paths into a different repository.
	paths := []string{".doan/canvases", ".doan", ".doan/config.json"}
	if !local {
		paths = append(paths, ".gitattributes")
	}
	for _, p := range paths {
		state, _, e := repo.Resolve(root, root, p)
		if e != nil {
			return Outcome{}, internal(e)
		}
		// A dangling link is missing to readers, but a write can create its outside target.
		if state == repo.Missing {
			info, err := os.Lstat(filepath.Join(root, p))
			if err != nil && !os.IsNotExist(err) {
				return Outcome{}, internal(err)
			}
			if err == nil && info.Mode()&os.ModeSymlink != 0 {
				return Outcome{}, usageError("Initialization path is a dangling symlink: " + p)
			}
		}
		if state == repo.Outside {
			return Outcome{}, usageError("Initialization path leaves repository: " + p)
		}
	}
	b, e := json.MarshalIndent(config, "", "  ")
	if e != nil {
		return Outcome{}, internal(e)
	}
	// The resolved token path can break the schema where the typed one did not; init must never publish a broken config.
	if _, code := repo.ParseConfig(b); code != "" {
		return Outcome{}, usageError("Config paths must satisfy the config schema")
	}
	created := []string{}
	// The repository is the first write, after every check that can refuse; a later failure removes it again.
	var claimed repo.ClaimedGit
	if createGit {
		if claimed, failure = initGit(ctx, root); failure != nil {
			return Outcome{}, failure
		}
		defer func() { failure = rollbackGit(claimed, failure) }()
		created = append(created, ".git/")
		if storage = repo.ReadStorage(root, ctx.Home); storage.Storage != "local" {
			if failure := storageFailure(storage); failure != nil {
				return Outcome{}, failure
			}
		}
	}
	// For separate folders, reserve the mapping before changing project files.
	publish := func() error {
		if local {
			changed, err := repo.WriteStorage(root, ctx.Home, "local")
			if err != nil {
				return excludeFailure()
			}
			if changed {
				created = append(created, repo.ExcludeLabel)
				claimed.WroteExclude = true
			}
		}
		if !local {
			changed, err := writeAttributes(root)
			if err != nil {
				return &Error{Code: "internal_error", Message: "Cannot prepare .gitattributes for repo storage", NextSteps: []string{"Make .gitattributes readable and writable inside the repository, then retry"}}
			}
			if changed {
				created = append(created, ".gitattributes")
			}
		}
		if _, e := os.Stat(filepath.Join(root, ".doan/canvases")); os.IsNotExist(e) {
			created = append(created, ".doan/canvases/")
		} else if e != nil {
			return e
		}
		if e := os.MkdirAll(filepath.Join(root, ".doan/canvases"), 0755); e != nil {
			return e
		}
		if e := os.MkdirAll(filepath.Join(root, ".doan"), 0755); e != nil {
			return e
		}
		return repo.WriteStaged(filepath.Dir(configPath), ".config-*", 0644, append(b, '\n'), func(temp string) error {
			return rename(temp, configPath)
		})
	}
	if sourceMapping != nil {
		var mappingChanged bool
		mappingChanged, e = repo.WriteSourceConfig(root, ctx.Home, *sourceMapping, func(repo.SourceMappingFile) error { return configPrecondition(root, nil)() }, publish)
		if mappingChanged {
			created = append(created, repo.SourceMappingLabel)
		}
	} else if local {
		var release func()
		if release, e = repo.LockProjectAndCommon(root, ctx.Home); e == nil {
			if e = configPrecondition(root, nil)(); e == nil {
				e = publish()
			}
			release()
		}
	} else {
		e = writeProjectConfig(root, nil, publish)
	}
	if e != nil {
		return Outcome{}, sourceWriteFailure(e)
	}
	created = append(created, ".doan/config.json")
	sort.Strings(created)
	result["storage"] = repo.ReadStorage(root, ctx.Home).Storage
	result["initialized"] = true
	result["created"] = created
	return Outcome{Result: result}, nil
}
