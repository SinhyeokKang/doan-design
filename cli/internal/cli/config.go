package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

func Config(ctx Context, f Flags, args []string) (Outcome, *Error) {
	if f.ClearSource && (f.SourceFolder != "" || f.Given["source-folder"]) {
		return Outcome{}, usageError("--source-folder and --clear-source cannot be combined")
	}
	if (f.ClearSource || f.SourceFolder != "" || f.Given["source-folder"]) && (f.Storage != "" || f.GitInit || f.TokenCSSSet || f.ClearTokenCSS || len(f.AddServe) > 0 || len(f.RemoveServe) > 0) {
		return Outcome{}, usageError("Source changes must be made separately from other config writes")
	}
	if failure := validateStorage(f); failure != nil {
		return Outcome{}, failure
	}
	if (f.Given["storage"] || f.Storage != "") && (f.TokenCSSSet || f.ClearTokenCSS || len(f.AddServe) > 0 || len(f.RemoveServe) > 0) {
		return Outcome{}, usageError("--storage cannot be combined with other config write flags")
	}
	if f.GitInit && f.Storage != "local" {
		return Outcome{}, usageError("--git-init needs --storage local")
	}
	if len(args) != 0 {
		return Outcome{}, usageError("config takes no positional arguments")
	}
	if f.TokenCSSSet && f.ClearTokenCSS {
		return Outcome{}, usageError("--token-css and --clear-token-css cannot be combined")
	}
	r, failure := repository(ctx, f)
	if failure != nil {
		return Outcome{}, failure
	}
	ops := configOps{TokenCSSSet: f.TokenCSSSet, ClearTokenCSS: f.ClearTokenCSS}
	if f.TokenCSSSet {
		ops.TokenCSS, failure = sourceConfigPath(ctx, r, f.TokenCSS, true)
		if failure != nil {
			return Outcome{}, failure
		}
	}

	for _, path := range f.AddServe {
		p, failure := sourceConfigPath(ctx, r, path, false)
		if failure != nil {
			return Outcome{}, failure
		}
		ops.AddServe = append(ops.AddServe, p)
	}
	if len(f.RemoveServe) > 0 {
		inputRoot := f.Repo
		if inputRoot == "" {
			inputRoot = ctx.Start
		} else if !filepath.IsAbs(inputRoot) {
			inputRoot = filepath.Join(ctx.Start, inputRoot)
		}
		for {
			state, relative, err := repo.InsideRelative(r.Root, inputRoot)
			if err != nil {
				return Outcome{}, internal(err)
			}
			if state == repo.Inside && relative == "." {
				break
			}
			parent := filepath.Dir(inputRoot)
			if parent == inputRoot {
				return Outcome{}, usageError("Repository root spelling could not be resolved")
			}
			inputRoot = parent
		}
		for _, path := range f.RemoveServe {
			paths, failure := configRemovalPaths(r.Root, inputRoot, path, r.Config.Serve)
			if failure != nil {
				return Outcome{}, failure
			}
			ops.RemoveServe = append(ops.RemoveServe, paths...)
		}
	}
	next, changed, failure := applyConfigOps(r.Config, ops)
	if failure != nil {
		return Outcome{}, failure
	}
	if f.ClearSource && len(next.Sources) > 0 {
		next.Sources = nil
		next.V = 1
		changed = true
	}
	var sourceMapping *repo.SourceMapping
	if f.SourceFolder != "" || f.Given["source-folder"] {
		if repo.ReadStorage(r.Root, ctx.Home).Reason == "not_git" {
			return Outcome{}, usageError("A source connection requires a Git repository for the Doan project")
		}
		mapping, failure := prepareSource(ctx, r.Root, r.Config, f.SourceFolder)
		if failure != nil {
			return Outcome{}, failure
		}
		sourceMapping = &mapping
		state, _, err := repo.Resolve(r.Root, r.Root, ".doan/config.json")
		if err != nil {
			return Outcome{}, internal(err)
		}
		if state != repo.Inside {
			return Outcome{}, usageError("Config path must be inside the repository")
		}
		changed = len(next.Sources) == 0 || next.Sources[0].Remote != mapping.Remote || next.V != 2
		next.V = 2
		next.Sources = []repo.Source{{Remote: mapping.Remote}}
	}
	var storageResult map[string]any
	if f.Given["storage"] || f.Storage != "" {
		out, failure := configStorage(ctx, r.Root, f)
		if failure != nil {
			return Outcome{}, failure
		}
		storageResult = out.Result.(map[string]any)
	}
	if changed {
		if len(next.Sources) == 0 {
			next.V = 1
		}
		data, err := json.MarshalIndent(next, "", "  ")
		if err != nil {
			return Outcome{}, internal(err)
		}
		if _, code := repo.ParseConfig(data); code != "" {
			return Outcome{}, usageError("Config paths must satisfy the config schema")
		}
		// Resolve the output too: a linked .doan must never redirect writes outside the repo.
		state, relative, err := repo.Resolve(r.Root, r.Root, ".doan/config.json")
		if err != nil {
			return Outcome{}, internal(err)
		}
		if state != repo.Inside {
			return Outcome{}, usageError("Config path must be inside the repository")
		}
		path := filepath.Join(r.Root, relative)
		publish := func() error { return writeConfig(path, append(data, '\n')) }
		var writeErr error
		if sourceMapping != nil {
			writeErr = repo.WriteSourceConfig(r.Root, ctx.Home, *sourceMapping, publish)
		} else {
			writeErr = publish()
		}
		if err := writeErr; err != nil {
			return Outcome{}, internal(err)
		}
	} else if sourceMapping != nil {
		var err error
		changed, err = repo.WriteSourceMapping(r.Root, ctx.Home, *sourceMapping)
		if err != nil {
			return Outcome{}, internal(err)
		}
	}
	serve := append([]string{}, next.Serve...)
	result := map[string]any{"repo": r.Root, "serve": serve, "changed": changed}
	if len(next.Sources) > 0 {
		result["sources"] = next.Sources
	}
	addStorageResult(result, repo.ReadStorage(r.Root, ctx.Home))
	if next.TokenCSS != "" {
		result["tokenCss"] = next.TokenCSS
	}
	if storageResult != nil {
		result["changed"] = changed || storageResult["changed"] == true
		written := storageResult["written"].([]string)
		if changed {
			written = append(written, ".doan/config.json")
		}
		result["written"] = written
		result["guidance"] = storageResult["guidance"]
	}
	return Outcome{Result: result}, nil
}

func configPath(root, path string, token bool) (string, *Error) {
	if path == "" {
		return "", usageError("Config paths must not be empty")
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(root, path)
	}
	state, relative, err := repo.InsideRelative(root, path)
	if err != nil {
		return "", internal(err)
	}
	if state == repo.Missing {
		return "", usageError("Config path does not exist")
	}
	if state == repo.Outside {
		return "", usageError("Config path is outside the repository")
	}
	info, err := os.Stat(filepath.Join(root, relative))
	if err != nil {
		return "", internal(err)
	}
	if token {
		if !info.Mode().IsRegular() {
			return "", usageError("Token CSS must be a regular file")
		}
	} else {
		typed, err := withheldAsTyped(root, path)
		if err != nil {
			return "", internal(err)
		}
		if relative == "." || repo.MetadataPath(relative) || repo.Withheld(relative) || typed {
			return "", usageError("Serve paths must not be the repository root, .doan metadata, a .git directory or .env file, or inside one")
		}
		if !info.Mode().IsRegular() && !info.IsDir() {
			return "", usageError("Serve paths must be regular files or directories")
		}
	}
	return relative, nil
}

// withheldAsTyped judges the path as typed below root, so a link named .env-docs is refused even when it resolves to an
// allowed directory. Under another spelling of root it cuts at the farthest ancestor that is root, which keeps a typed
// in-repo link back to root in the name (belowRoot cuts at the nearest).
func withheldAsTyped(root, path string) (bool, error) {
	typed, err := filepath.Rel(root, path)
	if err != nil || typed == ".." || strings.HasPrefix(typed, ".."+string(filepath.Separator)) {
		rootInfo, err := os.Stat(root)
		if err != nil {
			return false, err
		}
		typed = ""
		path = filepath.Clean(path)
		for ancestor := path; ; ancestor = filepath.Dir(ancestor) {
			if info, err := os.Stat(ancestor); err == nil && os.SameFile(info, rootInfo) {
				if typed, err = filepath.Rel(ancestor, path); err != nil {
					return false, err
				}
			}
			if filepath.Dir(ancestor) == ancestor {
				break
			}
		}
	}
	return repo.Withheld(filepath.ToSlash(typed)), nil
}

func writeConfig(path string, data []byte) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	return repo.WriteStaged(filepath.Dir(path), ".config-*", info.Mode().Perm(), data, func(temp string) error {
		return os.Rename(temp, path)
	})
}

// Removal compares stored identities even after a build deletes their targets.
func configRemovalPaths(root, inputRoot, path string, stored []string) ([]string, *Error) {
	if path == "" {
		return nil, usageError("Config paths must not be empty")
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(root, path)
	}
	relative := ""
	for _, base := range []string{root, inputRoot} {
		rel, err := filepath.Rel(base, path)
		if err != nil {
			return nil, internal(err)
		}
		if rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			relative = filepath.ToSlash(rel)
			break
		}
	}
	if relative == "" {
		// A third spelling of the root, through a link or another letter case or Unicode form.
		rel, err := belowRoot(root, path)
		if err != nil {
			return nil, internal(err)
		}
		relative = filepath.ToSlash(rel)
	}
	state, canonical, err := repo.InsideRelative(root, path)
	if err != nil {
		return nil, internal(err)
	}
	if state == repo.Outside || (state == repo.Missing && relative == "") {
		return nil, usageError("Config path is outside the repository")
	}
	paths := []string{}
	if relative != "" {
		paths = append(paths, relative)
	}
	if state == repo.Inside {
		paths = append(paths, canonical)
	}
	for _, value := range stored {
		cleaned := filepath.ToSlash(filepath.Clean(value))
		if slices.Contains(paths, cleaned) {
			paths = append(paths, value)
			continue
		}
		if state == repo.Inside {
			storedState, storedPath, err := repo.InsideRelative(root, filepath.Join(root, value))
			if err != nil {
				return nil, internal(err)
			}
			if storedState == repo.Inside && storedPath == canonical {
				paths = append(paths, value)
			}
		}
	}
	return paths, nil
}
