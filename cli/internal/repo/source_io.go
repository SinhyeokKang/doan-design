package repo

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

type SourceInfo struct {
	resolver *Resolver // Shared by scope discovery and asset resolution during this command.
	Remote   string    `json:"remote"`
	Path     string    `json:"path,omitempty"`
	State    string    `json:"state"`
	Scope    []string  `json:"scope"`
}

func sourceFacts(folder, home, userData string) SourceFolderFacts {
	facts := SourceFolderFacts{UserData: userData}
	info, err := os.Stat(folder)
	if err != nil || !info.IsDir() {
		return facts
	}
	facts.Exists = true
	remotes := ReadGitRemotes(folder, home)
	facts.GitTop = remotes.OK || remotes.Reason != "not_repository"
	facts.Uncertain = (!remotes.OK && facts.GitTop) || remotes.Uncertain
	if remotes.OK {
		for _, url := range remotes.URLs {
			if remote := normalizeRemote(url); remote != "" && !slices.Contains(facts.Remotes, remote) {
				facts.Remotes = append(facts.Remotes, remote)
			}
		}
	}
	return facts
}

func PrepareSource(root, folder, home, userData, configured, selected string) (SourceMapping, error) {
	doanRoot, err := canonical(root)
	if err != nil {
		return SourceMapping{}, err
	}
	folder, err = filepath.Abs(folder)
	if err != nil {
		return SourceMapping{}, err
	}
	folder, err = canonical(folder)
	if err != nil {
		return SourceMapping{}, errors.New("Source folder cannot be resolved")
	}
	if userData != "" {
		if real, err := canonical(userData); err == nil {
			userData = real
		} else if !os.IsNotExist(err) {
			return SourceMapping{}, err
		}
	}
	facts := sourceFacts(folder, home, userData)
	if reason := sourceFolderRefusal(doanRoot, folder, facts); reason != "" {
		return SourceMapping{}, errors.New("Source folder refused: " + reason)
	}
	remote := configured
	if remote == "" {
		remote = selected
	}
	match := slices.Contains(facts.Remotes, remote)
	if configured == "" && !match && len(facts.Remotes) > 1 {
		candidates := make([]string, 0, len(facts.Remotes))
		for _, identity := range facts.Remotes {
			candidates = append(candidates, strings.TrimPrefix(identity, "github.com/"))
		}
		return SourceMapping{}, errors.New("Choose one repository with --source-remote <owner/repo>: " + strings.Join(candidates, ", "))
	}
	if remote != "" {
		if !match {
			if facts.Uncertain {
				return SourceMapping{}, errors.New("Source repository identity could not be determined")
			}
			return SourceMapping{}, errors.New("Source folder does not match the requested GitHub repository")
		}
	} else {
		if len(facts.Remotes) != 1 || facts.Uncertain {
			return SourceMapping{}, errors.New("Source repository cannot be determined unambiguously")
		}
		remote = facts.Remotes[0]
	}
	return SourceMapping{Remote: remote, Path: folder}, nil
}

func sourceMappingPath(root, home string) (string, error) {
	loc, err := gitLocation(root, home)
	if err != nil {
		return "", err
	}
	state, _, err := Resolve(loc.common, loc.common, "info")
	if err != nil {
		return "", err
	}
	if state == Outside {
		return "", errors.New("Git info directory leaves the common Git directory")
	}
	return filepath.Join(loc.common, "info/doan-source"), nil
}

func WriteSourceMapping(root, home string, mapping SourceMapping) (bool, error) {
	return WriteSourceConfig(root, home, mapping, nil, nil)
}

// LockDirectory serializes writers without creating a lock file. Close the handle to release it.
func LockDirectory(path string) (*os.File, error) {
	lock, err := os.OpenFile(path, os.O_RDONLY|syscall.O_DIRECTORY, 0)
	if err != nil {
		return nil, err
	}
	for {
		err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX)
		if !errors.Is(err, syscall.EINTR) {
			break
		}
	}
	if err != nil {
		lock.Close()
		return nil, err
	}
	// A Git rollback can remove this directory while the writer is waiting.
	opened, err := lock.Stat()
	if err == nil {
		var current os.FileInfo
		current, err = os.Stat(path)
		if err == nil && !os.SameFile(opened, current) {
			err = errors.New("Directory changed while waiting to write")
		}
	}
	if err != nil {
		lock.Close()
		return nil, err
	}
	return lock, nil
}

// Ordinary writers share the project lock even without Git. Worktrees also share the
// mapping lock. Acquire distinct directories in a consistent order when their roles overlap.
func WriteSourceConfig(root, home string, mapping SourceMapping, validate, publish func() error) (bool, error) {
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return false, err
	}
	project, err := canonical(root)
	if err != nil {
		return false, err
	}
	common := filepath.Dir(filepath.Dir(path))
	dirs := []string{project, common}
	slices.Sort(dirs)
	for _, dir := range slices.Compact(dirs) {
		lock, err := LockDirectory(dir)
		if err != nil {
			return false, err
		}
		defer lock.Close()
	}
	if validate != nil {
		if err := validate(); err != nil {
			return false, err
		}
	}
	before, info, err := readExclude(path)
	if err != nil {
		return false, err
	}
	// An unreadable earlier mapping is replaced, as a missing one would be: readers treat it as no mapping.
	mappings, err := ParseSourceMappings(before)
	if err != nil {
		mappings = SourceMappingFile{V: 2}
	}
	next, err := FormatSourceMappings(mappings.Upsert(mapping))
	if err != nil {
		return false, err
	}
	changed, err := replaceSourceMapping(path, before, next, info)
	if err != nil || publish == nil {
		return changed, err
	}
	if err = publish(); err == nil || !changed {
		return changed, err
	}
	current, _, readErr := readExclude(path)
	if readErr != nil {
		return false, errors.Join(err, readErr)
	}
	if !bytes.Equal(current, next) {
		return false, errors.Join(err, errors.New("Source mapping changed before rollback; it was preserved"))
	}
	var rollbackErr error
	if info == nil {
		rollbackErr = os.Remove(path)
	} else {
		rollbackErr = WriteStaged(filepath.Dir(path), ".source-*", info.Mode().Perm(), before, func(temp string) error { return os.Rename(temp, path) })
	}
	if rollbackErr != nil {
		return false, errors.Join(err, rollbackErr)
	}
	return false, err
}

func replaceSourceMapping(path string, data, next []byte, info os.FileInfo) (bool, error) {
	if bytes.Equal(data, next) {
		return false, nil
	}
	if !excludeWritable(path, info) {
		return false, errors.New("Source mapping is not writable")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return false, err
	}
	err := WriteStaged(filepath.Dir(path), ".source-*", 0600, next, func(temp string) error {
		current, currentInfo, err := readExclude(path)
		if err != nil {
			return err
		}
		if !bytes.Equal(data, current) || (info == nil) != (currentInfo == nil) || (info != nil && !os.SameFile(info, currentInfo)) {
			return errors.New("Source mapping changed before replacement")
		}
		return os.Rename(temp, path)
	})
	return err == nil, err
}

func ReadSource(root, home, userData string, config Config) (*SourceInfo, error) {
	if len(config.Sources) == 0 {
		return nil, nil
	}
	result := &SourceInfo{Remote: config.Sources[0].Remote, State: "not_mapped", Scope: []string{}}
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return result, nil
	}
	data, _, err := readExclude(path)
	if err != nil {
		return result, nil
	}
	mappings, err := ParseSourceMappings(data)
	if err != nil {
		return result, nil
	}
	mapping, ok := mappings.Lookup(result.Remote)
	if !ok {
		return result, nil
	}
	result.Path = mapping.Path
	folder, err := canonical(mapping.Path)
	if err != nil {
		if IsMissingPath(err) {
			result.State = "missing"
		}
		return result, nil
	}
	doanRoot, err := canonical(root)
	if err != nil {
		return nil, err
	}
	if userData != "" {
		if real, err := canonical(userData); err == nil {
			userData = real
		} else if !os.IsNotExist(err) {
			return nil, err
		}
	}
	facts := sourceFacts(folder, home, userData)
	state := ResolveSourceStates(doanRoot, Config{Sources: config.Sources[:1]}, SourceMappingFile{Sources: []SourceMapping{{Remote: mapping.Remote, Path: folder}}}, map[string]SourceFolderFacts{folder: facts})[0]
	result.State, result.Path = state.State, state.Path
	if result.State == "mapped" {
		result.Path = folder
		result.resolver = NewResolver(folder)
		result.Scope, err = result.resolver.sourceScope(config)
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}
