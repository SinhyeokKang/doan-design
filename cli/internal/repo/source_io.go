package repo

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"
)

type SourceInfo struct {
	Remote string   `json:"remote"`
	Path   string   `json:"path,omitempty"`
	State  string   `json:"state"`
	Scope  []string `json:"scope"`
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
	facts.Uncertain = !remotes.OK || remotes.Uncertain
	if remotes.OK {
		for _, url := range remotes.URLs {
			if remote := normalizeRemote(url); remote != "" && !slices.Contains(facts.Remotes, remote) {
				facts.Remotes = append(facts.Remotes, remote)
			}
		}
	}
	return facts
}

func PrepareSource(root, folder, home, userData, remote string) (SourceMapping, error) {
	doanRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return SourceMapping{}, err
	}
	folder, err = filepath.Abs(folder)
	if err != nil {
		return SourceMapping{}, err
	}
	folder, err = filepath.EvalSymlinks(folder)
	if err != nil {
		return SourceMapping{}, errors.New("Source folder cannot be resolved")
	}
	if userData != "" {
		if real, err := filepath.EvalSymlinks(userData); err == nil {
			userData = real
		}
	}
	facts := sourceFacts(folder, home, userData)
	if reason := sourceFolderRefusal(doanRoot, folder, facts); reason != "" {
		return SourceMapping{}, errors.New("Source folder refused: " + reason)
	}
	if remote != "" {
		if !slices.Contains(facts.Remotes, remote) {
			return SourceMapping{}, errors.New("Source folder does not match the configured repository")
		}
	} else {
		// Ambiguous discovery is left to the explicit selection workflow; never prefer origin.
		if len(facts.Remotes) != 1 || ReadGitRemotes(folder, home).Uncertain {
			return SourceMapping{}, errors.New("Source repository cannot be determined unambiguously")
		}
		remote = facts.Remotes[0]
	}
	return SourceMapping{V: 1, Remote: remote, Path: folder}, nil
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
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return false, err
	}
	next, err := formatSourceMapping(mapping)
	if err != nil {
		return false, err
	}
	data, info, err := readExclude(path)
	if err != nil {
		return false, err
	}
	if bytes.Equal(data, next) {
		return false, nil
	}
	if !excludeWritable(path, info) {
		return false, errors.New("Source mapping is not writable")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return false, err
	}
	err = WriteStaged(filepath.Dir(path), ".source-*", 0600, next, func(temp string) error {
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

// Publishing config last makes it discoverable only after its local mapping exists.
// A failed publish restores the prior mapping unless another writer has replaced it.
func WriteSourceConfig(root, home string, mapping SourceMapping, publish func() error) error {
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return err
	}
	before, info, err := readExclude(path)
	if err != nil {
		return err
	}
	changed, err := WriteSourceMapping(root, home, mapping)
	if err != nil {
		return err
	}
	if err = publish(); err == nil || !changed {
		return err
	}
	next, formatErr := formatSourceMapping(mapping)
	if formatErr != nil {
		return errors.Join(err, formatErr)
	}
	current, _, readErr := readExclude(path)
	if readErr != nil {
		return errors.Join(err, readErr)
	}
	if !bytes.Equal(current, next) {
		return errors.Join(err, errors.New("Source mapping changed before rollback; it was preserved"))
	}
	var rollbackErr error
	if info == nil {
		rollbackErr = os.Remove(path)
	} else {
		rollbackErr = WriteStaged(filepath.Dir(path), ".source-*", info.Mode().Perm(), before, func(temp string) error { return os.Rename(temp, path) })
	}
	return errors.Join(err, rollbackErr)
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
	mapping, err := parseSourceMapping(data)
	if err != nil || mapping.Remote != result.Remote {
		return result, nil
	}
	result.Path = mapping.Path
	folder, err := filepath.EvalSymlinks(mapping.Path)
	if err != nil {
		if IsMissingPath(err) {
			result.State = "missing"
		}
		return result, nil
	}
	doanRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil, err
	}
	if userData != "" {
		if real, err := filepath.EvalSymlinks(userData); err == nil {
			userData = real
		}
	}
	facts := sourceFacts(folder, home, userData)
	if refusal := sourceFolderRefusal(doanRoot, folder, facts); refusal == "overlap" || refusal == "protected" {
		result.Path = ""
		return result, nil
	}
	result.State = sourceState(config, &mapping, facts)
	if result.State == "mapped" {
		result.Path = folder
		result.Scope, err = sourceScope(config, folder)
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}
