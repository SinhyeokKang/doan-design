package cli

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

func sourceUserData(ctx Context) string {
	if filepath.IsAbs(ctx.RuntimePath) {
		return filepath.Dir(ctx.RuntimePath)
	}
	if runtime := os.Getenv("DOAN_RUNTIME"); filepath.IsAbs(runtime) {
		return filepath.Dir(runtime)
	}
	if ctx.Home == "" {
		return ""
	}
	return filepath.Join(ctx.Home, "Library", "Application Support", "doan")
}

func attachSource(ctx Context, r repo.Repository) (repo.Repository, *Error) {
	sources, err := repo.ReadSources(r.Root, ctx.Home, sourceUserData(ctx), r.Config)
	if err != nil {
		return r, internal(err)
	}
	r.Sources = sources
	return r, nil
}

// sourceOperations lists the source flags given; config takes at most one of them.
func sourceOperations(f Flags) []string {
	ops := []string{}
	for _, name := range []string{"add-source", "source-folder", "remove-source", "clear-source"} {
		given := f.Given[name] || (name == "source-folder" && f.SourceFolder != "")
		if name == "clear-source" {
			given = f.ClearSource
		}
		if given {
			ops = append(ops, name)
		}
	}
	return ops
}

func validateSourceRemote(f Flags) *Error {
	linking := f.SourceFolder != "" || f.Given["source-folder"] || f.Given["add-source"]
	if (f.SourceRemote != "" || f.Given["source-remote"]) && !linking {
		return usageError("--source-remote requires --source-folder or --add-source")
	}
	if f.Given["source-name"] && !linking {
		return usageError("--source-name requires --source-folder or --add-source")
	}
	if (f.SourceRemote != "" || f.Given["source-remote"]) && repo.GitHubIdentity(f.SourceRemote) == "" {
		return usageError("--source-remote needs a GitHub repository in owner/repo form")
	}
	if f.Given["source-name"] && !repo.ValidateSourceName(f.SourceName) {
		return usageError(repo.ErrSourceName.Error())
	}
	return nil
}

// sourceTarget picks the configured source --source-folder relinks: the one --source-name or --source-remote names,
// else the only one. It is -1 for a first link.
func sourceTarget(config repo.Config, f Flags) (int, *Error) {
	if len(config.Sources) == 0 {
		return -1, nil
	}
	if f.Given["source-name"] && f.SourceRemote != "" {
		return 0, usageError("Choose the source with --source-name or --source-remote, not both")
	}
	target := f.SourceName
	if f.SourceRemote != "" {
		target = repo.GitHubIdentity(f.SourceRemote)
	}
	if target == "" {
		if len(config.Sources) > 1 {
			return 0, usageError(repo.ErrSourceAmbiguous.Error())
		}
		return 0, nil
	}
	i, ok := repo.FindSource(config, target)
	if !ok {
		if f.SourceRemote != "" {
			return 0, usageError("--source-remote must match a configured repository")
		}
		return 0, usageError(repo.ErrSourceNotFound.Error())
	}
	return i, nil
}

// prepareSource checks the folder for --source-folder (a first link or a relink) or, with adding, for a new source. It
// returns the device mappings it decided from, which publication compares under the lock.
func prepareSource(ctx Context, root string, config repo.Config, f Flags, adding bool) (repo.SourceMapping, repo.SourceMappingFile, *Error) {
	seen := repo.ReadSourceMappings(root, ctx.Home)
	mapping, failure := prepareSourceFolder(ctx, root, config, f, adding)
	return mapping, seen, failure
}

func prepareSourceFolder(ctx Context, root string, config repo.Config, f Flags, adding bool) (repo.SourceMapping, *Error) {
	folder := f.SourceFolder
	if adding {
		folder = f.AddSource
	}
	if folder == "" {
		return repo.SourceMapping{}, usageError("A source folder is required")
	}
	if !filepath.IsAbs(folder) {
		folder = filepath.Join(ctx.Start, folder)
	}
	selected := repo.GitHubIdentity(f.SourceRemote)
	configured := ""
	if !adding {
		i, failure := sourceTarget(config, f)
		if failure != nil {
			return repo.SourceMapping{}, failure
		}
		if i >= 0 {
			configured = config.Sources[i].Remote
		}
	}
	others := map[string]string{}
	if len(config.Sources) > 0 {
		sources, err := repo.ReadSources(root, ctx.Home, sourceUserData(ctx), config)
		if err != nil {
			return repo.SourceMapping{}, internal(err)
		}
		others = repo.MappedSourceFolders(sources, configured)
	}
	mapping, err := repo.PrepareSource(root, folder, ctx.Home, sourceUserData(ctx), configured, selected, others)
	if err != nil {
		return repo.SourceMapping{}, usageError(err.Error())
	}
	return mapping, nil
}

func sourceConfigPath(ctx Context, r repo.Repository, p string, token bool) (string, *Error) {
	if !r.Config.IsSourcePath(p) {
		return configPath(r.Root, p, token)
	}
	r, failure := attachSource(ctx, r)
	if failure != nil {
		return "", failure
	}
	resolver := repo.NewSourceResolver(r.Root, r.Sources)
	state, real, err := resolver.Resolve(r.Root, p)
	if err != nil {
		return "", internal(err)
	}
	if state != repo.Inside {
		return "", usageError("Source path must exist inside a linked source repository")
	}
	info, err := os.Stat(resolver.FilePath(real))
	if err != nil {
		return "", internal(err)
	}
	if token && !info.Mode().IsRegular() {
		return "", usageError("Token CSS must be a regular file")
	}
	if !token && !info.Mode().IsRegular() && !info.IsDir() {
		return "", usageError("Serve paths must be regular files or directories")
	}
	return real, nil
}

// linkSource publishes a first link, named when name is given, or a relink of the configured source.
func linkSource(root, home, userData string, seen repo.SourceMappingFile, config *repo.Config, mapping repo.SourceMapping, name string) ([]string, *Error) {
	expected := *config
	if len(config.Sources) == 0 {
		next, _, err := repo.AddSource(*config, mapping.Remote, name)
		if err != nil {
			return nil, usageError(err.Error())
		}
		*config = next
	}
	return publishSource(root, home, userData, seen, &expected, *config, mapping)
}

// publishSource writes mapping and, when it differs from expected, next. expected nil means no config yet. Both are
// rechecked under the locks, with the mappings other worktrees may have written meanwhile: mapping's remote must still
// map as it did in seen, unless it already maps to mapping.
func publishSource(root, home, userData string, seen repo.SourceMappingFile, expected *repo.Config, next repo.Config, mapping repo.SourceMapping) ([]string, *Error) {
	written := []string{}
	var publish func() error
	if expected == nil || !reflect.DeepEqual(*expected, next) {
		var failure *Error
		if publish, failure = configPublisher(root, next); failure != nil {
			return nil, failure
		}
		written = append(written, ".doan/config.json")
	}
	validate := func(mappings repo.SourceMappingFile) error {
		if err := configPrecondition(root, expected)(); err != nil {
			return err
		}
		if current, _ := mappings.Lookup(mapping.Remote); current != mapping && !sameMapping(seen, mappings, mapping.Remote) {
			return staleLink()
		}
		reason, err := repo.SourceRefusal(root, userData, next, mappings, mapping)
		if err != nil {
			return err
		}
		if reason != "" {
			return usageError("Source folder refused: " + reason)
		}
		return nil
	}
	changed, err := repo.WriteSourceConfig(root, home, mapping, validate, publish)
	if err != nil {
		return nil, sourceWriteFailure(err)
	}
	if changed {
		written = append(written, repo.SourceMappingLabel)
	}
	return written, nil
}

// sourcePromotionGuidance tells the person what moved when a second source made the project v3.
func sourcePromotionGuidance(name string) string {
	return "Sources now have their own folders, so the first source's files moved from .doan/source/ to .doan/sources/" + name + "/. Token CSS and shared paths were updated; change canvas links from ../source/ to ../sources/" + name + "/ and data-doan-implements paths from .doan/source/ to .doan/sources/" + name + "/."
}

// sourceWriteFailure keeps a command's own failure unless joined with a rollback error, and reports a mapping-file refusal as usage_error (§12 'Linked source').
func sourceWriteFailure(err error) *Error {
	if problem, ok := err.(*Error); ok {
		return problem
	}
	var refusal *repo.SourceMappingRefusal
	if errors.As(err, &refusal) {
		return &Error{Code: "usage_error", Message: refusal.Message, NextSteps: []string{refusal.Step}}
	}
	return internal(err)
}

func staleLink() *Error {
	return usageError("Source link changed before publication; retry with the current link")
}

func sameMapping(a, b repo.SourceMappingFile, remote string) bool {
	x, xok := a.Lookup(remote)
	y, yok := b.Lookup(remote)
	return xok == yok && x == y
}

// updateSourceConfig publishes next, which holds paths resolved through the links in seen, only while every configured
// source still maps as it did then.
func updateSourceConfig(r repo.Repository, next repo.Config, home string, seen repo.SourceMappingFile) *Error {
	publish, failure := configPublisher(r.Root, next)
	if failure != nil {
		return failure
	}
	release, err := repo.LockProjectAndCommon(r.Root, home)
	if err != nil {
		return internal(err)
	}
	defer release()
	if err := configPrecondition(r.Root, &r.Config)(); err != nil {
		if problem, ok := err.(*Error); ok {
			return problem
		}
		return internal(err)
	}
	current := repo.ReadSourceMappings(r.Root, home)
	for _, source := range r.Config.Sources {
		if !sameMapping(seen, current, source.Remote) {
			return staleLink()
		}
	}
	if err := publish(); err != nil {
		return internal(err)
	}
	return nil
}
