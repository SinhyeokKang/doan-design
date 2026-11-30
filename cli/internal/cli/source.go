package cli

import (
	"os"
	"path/filepath"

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

func prepareSource(ctx Context, root string, config repo.Config, folder string) (repo.SourceMapping, *Error) {
	if folder == "" {
		return repo.SourceMapping{}, usageError("--source-folder needs a folder")
	}
	if !filepath.IsAbs(folder) {
		folder = filepath.Join(ctx.Start, folder)
	}
	remote := ""
	if len(config.Sources) > 0 {
		remote = config.Sources[0].Remote
	}
	mapping, err := repo.PrepareSource(root, folder, ctx.Home, sourceUserData(ctx), remote)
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
	changed, err := repo.WriteSourceConfig(root, home, mapping, publish)
	if err != nil {
		return nil, internal(err)
	}
	if changed {
		written = append(written, repo.SourceMappingLabel)
	}
	return written, nil
}
