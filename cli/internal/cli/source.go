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
	return filepath.Join(ctx.Home, "Library", "Application Support", "doan")
}

func attachSource(ctx Context, r repo.Repository) (repo.Repository, *Error) {
	source, err := repo.ReadSource(r.Root, ctx.Home, sourceUserData(ctx), r.Config)
	if err != nil {
		return r, internal(err)
	}
	r.Source = source
	return r, nil
}

func validateSourceRemote(f Flags) *Error {
	if f.SourceRemote == "" && !f.Given["source-remote"] {
		return nil
	}
	if f.SourceFolder == "" {
		return usageError("--source-remote requires --source-folder")
	}
	if repo.GitHubIdentity(f.SourceRemote) == "" {
		return usageError("--source-remote needs a GitHub repository in owner/repo form")
	}
	return nil
}

func prepareSource(ctx Context, root string, config repo.Config, f Flags) (repo.SourceMapping, *Error) {
	folder := f.SourceFolder
	if folder == "" {
		return repo.SourceMapping{}, usageError("--source-folder needs a folder")
	}
	if !filepath.IsAbs(folder) {
		folder = filepath.Join(ctx.Start, folder)
	}
	selected := repo.GitHubIdentity(f.SourceRemote)
	configured := ""
	if len(config.Sources) > 0 {
		configured = config.Sources[0].Remote
		if selected != "" && selected != configured {
			return repo.SourceMapping{}, usageError("--source-remote must match the configured repository")
		}
	}
	mapping, err := repo.PrepareSource(root, folder, ctx.Home, sourceUserData(ctx), configured, selected)
	if err != nil {
		return repo.SourceMapping{}, usageError(err.Error())
	}
	return mapping, nil
}

func sourceConfigPath(ctx Context, r repo.Repository, p string, token bool) (string, *Error) {
	if len(r.Config.Sources) == 0 || !repo.IsSourcePath(p) {
		return configPath(r.Root, p, token)
	}
	r, failure := attachSource(ctx, r)
	if failure != nil {
		return "", failure
	}
	resolver := repo.NewSourceResolver(r.Root, r.Source)
	state, real, err := resolver.Resolve(r.Root, p)
	if err != nil {
		return "", internal(err)
	}
	if state != repo.Inside {
		return "", usageError("Source path must exist inside the linked source repository")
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

func linkSource(root, home string, config *repo.Config, mapping repo.SourceMapping) ([]string, *Error) {
	written := []string{}
	expected := *config
	configChanged := config.V != 2 || len(config.Sources) == 0 || config.Sources[0].Remote != mapping.Remote
	config.V = 2
	config.Sources = []repo.Source{{Remote: mapping.Remote}}
	publish, failure := configPublisher(root, *config)
	if failure != nil {
		return nil, failure
	}
	if configChanged {
		written = append(written, ".doan/config.json")
	} else {
		publish = nil
	}
	changed, err := repo.WriteSourceConfig(root, home, mapping, sourceConfigPrecondition(root, &expected), publish)
	if err != nil {
		var problem *Error
		if errors.As(err, &problem) {
			return nil, problem
		}
		return nil, internal(err)
	}
	if changed {
		written = append(written, repo.SourceMappingLabel)
	}
	return written, nil
}

var sourceConfigChanged = usageError("Project config changed before linking the source; retry with the current config")

// Recheck the snapshot after acquiring the mapping lock, before writing either file.
func sourceConfigPrecondition(root string, expected *repo.Config) func() error {
	return func() error {
		if expected == nil {
			if _, err := os.Lstat(filepath.Join(root, ".doan/config.json")); os.IsNotExist(err) {
				return nil
			} else if err != nil {
				return err
			}
		} else {
			current, err := repo.Find(root, root)
			if err != nil {
				return err
			}
			if reflect.DeepEqual(current.Config, *expected) {
				return nil
			}
		}
		return sourceConfigChanged
	}
}
