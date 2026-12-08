package repo

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

type SourceInfo struct {
	resolver *Resolver // Shared by scope discovery and asset resolution during this command.
	Name     string    `json:"name,omitempty"`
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

// PrepareSource checks a folder for one source. others holds the canonical folders of the project's other mapped
// sources, by remote; a write rechecks them under the lock.
func PrepareSource(root, folder, home, userData, configured, selected string, others map[string]string) (SourceMapping, error) {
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
	if userData, err = canonicalProtected(userData); err != nil {
		return SourceMapping{}, err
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
	if reason := CheckSourceDisjoint(doanRoot, userData, others, remote, folder); reason != "" {
		return SourceMapping{}, errors.New("Source folder refused: " + reason)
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

// ReadSourceMappings returns the device mapping file; a missing or invalid one has no mappings.
func ReadSourceMappings(root, home string) SourceMappingFile {
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return SourceMappingFile{V: 2}
	}
	data, _, err := readExclude(path)
	if err != nil {
		return SourceMappingFile{V: 2}
	}
	mappings, err := ParseSourceMappings(data)
	if err != nil {
		return SourceMappingFile{V: 2}
	}
	return mappings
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

// lockProjectAndCommon locks each distinct directory once, compared by real path: an exclusive lock taken twice on one
// directory waits for itself. common may be "" for none.
func lockProjectAndCommon(root, common string) (func(), error) {
	project, err := canonical(root)
	if err != nil {
		return nil, err
	}
	dirs := []string{project}
	if common != "" {
		if common, err = canonical(common); err != nil {
			return nil, err
		}
		dirs = append(dirs, common)
	}
	slices.Sort(dirs)
	locks := []*os.File{}
	release := func() {
		for _, lock := range locks {
			lock.Close()
		}
	}
	for _, dir := range slices.Compact(dirs) {
		lock, err := LockDirectory(dir)
		if err != nil {
			release()
			return nil, err
		}
		locks = append(locks, lock)
	}
	return release, nil
}

// LockProjectAndCommon takes the project lock and, in a Git repository, the common-directory lock that Git rollback
// holds, so a local init's exclude pair and a rollback's check cannot interleave.
func LockProjectAndCommon(root, home string) (func(), error) {
	loc, err := gitLocation(root, home)
	if err != nil {
		return lockProjectAndCommon(root, "")
	}
	return lockProjectAndCommon(root, loc.common)
}

// SourceMappingRefusal is a documented refusal of the mapping file that the person resolves, never a CLI bug.
type SourceMappingRefusal struct{ Message, Step string }

func (e *SourceMappingRefusal) Error() string { return e.Message }

// Ordinary writers share the project lock even without Git. Worktrees also share the
// mapping lock. Acquire distinct directories in a consistent order when their roles overlap.
// validate sees the mappings read under the lock; only mapping's remote changes in them.
func WriteSourceConfig(root, home string, mapping SourceMapping, validate func(SourceMappingFile) error, publish func() error) (bool, error) {
	path, err := sourceMappingPath(root, home)
	if err != nil {
		return false, err
	}
	release, err := lockProjectAndCommon(root, filepath.Dir(filepath.Dir(path)))
	if err != nil {
		return false, err
	}
	defer release()
	before, info, err := readExclude(path)
	if err != nil {
		return false, err
	}
	// A broken earlier file is replaced, as a missing one would be: readers treat it as no mapping. A later Doan's file is kept.
	mappings, err := ParseSourceMappings(before)
	if err != nil {
		var version struct{ V float64 }
		if json.Unmarshal(before, &version) == nil && version.V > 2 {
			return false, &SourceMappingRefusal{"Source mapping was written by a newer Doan; update Doan to change it", "Update Doan, then retry"}
		}
		mappings = SourceMappingFile{V: 2}
	}
	if validate != nil {
		if err := validate(mappings); err != nil {
			return false, err
		}
	}
	next, err := FormatSourceMappings(mappings.Upsert(mapping))
	if err != nil {
		return false, err
	}
	// Readers stop at the exclude limit, so a larger file would unmap every source.
	if len(next) > excludeLimit {
		return false, &SourceMappingRefusal{"Source mapping would exceed 1 MiB; remove mappings no worktree uses from .git/info/doan-source, then retry", "Remove mappings no worktree uses from " + SourceMappingLabel + ", then retry"}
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
		return false, &SourceMappingRefusal{"Source mapping is not writable", "Make " + SourceMappingLabel + " a regular writable file, then retry"}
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
			return &SourceMappingRefusal{"Source mapping changed before replacement", "Retry the command"}
		}
		return os.Rename(temp, path)
	})
	return err == nil, err
}

// ReadSources reads every configured source's state in config order. Mapped sources carry their serving scope and a
// resolver shared for this command.
func ReadSources(root, home, userData string, config Config) ([]*SourceInfo, error) {
	if len(config.Sources) == 0 {
		return nil, nil
	}
	mappings := ReadSourceMappings(root, home)
	doanRoot, err := canonical(root)
	if err != nil {
		return nil, err
	}
	if userData, err = canonicalProtected(userData); err != nil {
		return nil, err
	}
	canonicalMappings := SourceMappingFile{V: 2}
	facts := map[string]SourceFolderFacts{}
	for _, source := range config.Sources {
		mapping, ok := mappings.Lookup(source.Remote)
		if !ok {
			continue
		}
		// A recorded path that cannot be resolved stays as recorded and reads as missing, so the state shows where it was.
		if folder, err := canonical(mapping.Path); err == nil {
			mapping.Path = folder
			if _, seen := facts[folder]; !seen {
				facts[folder] = sourceFacts(folder, home, userData)
			}
		}
		canonicalMappings.Sources = append(canonicalMappings.Sources, mapping)
	}
	result := []*SourceInfo{}
	for i, state := range ResolveSourceStates(doanRoot, config, canonicalMappings, facts) {
		info := &SourceInfo{Name: state.Name, Remote: state.Remote, State: state.State, Path: state.Path, Scope: []string{}}
		if info.State == "mapped" {
			info.resolver = NewResolver(info.Path)
			// A scope that cannot be read makes only this source unavailable; its path stays known.
			if info.Scope, err = info.resolver.sourceScope(config, config.Sources[i]); err != nil {
				info.State, info.Scope, info.resolver = "not_mapped", []string{}, nil
			}
		}
		result = append(result, info)
	}
	return result, nil
}

// Prefix is the virtual root of this source's files in its project.
func (s *SourceInfo) Prefix() string {
	return Source{Name: s.Name, Remote: s.Remote}.Prefix()
}

// canonicalProtected resolves a protected folder that may not exist yet through its nearest existing ancestor, so a
// source cannot be linked above where it will be created.
func canonicalProtected(p string) (string, error) {
	if p == "" {
		return "", nil
	}
	rest := ""
	for existing := filepath.Clean(p); ; existing = filepath.Dir(existing) {
		real, err := canonical(existing)
		if err == nil {
			return filepath.Join(real, rest), nil
		}
		if !IsMissingPath(err) || filepath.Dir(existing) == existing {
			return "", err
		}
		rest = filepath.Join(filepath.Base(existing), rest)
	}
}

// SourceRefusal rechecks mapping's folder right before publication, resolved again, against the Doan folder, userData
// and the folders mappings records for config's other sources. It returns CheckSourceDisjoint's reason.
func SourceRefusal(root, userData string, config Config, mappings SourceMappingFile, mapping SourceMapping) (string, error) {
	doanRoot, err := canonical(root)
	if err != nil {
		return "", err
	}
	if userData, err = canonicalProtected(userData); err != nil {
		return "", err
	}
	candidate, err := canonical(mapping.Path)
	if err != nil {
		return "missing", nil
	}
	others := map[string]string{}
	for _, source := range config.Sources {
		if other, ok := mappings.Lookup(source.Remote); ok && source.Remote != mapping.Remote {
			// An unresolvable folder is compared as recorded: it may come back.
			folder, err := canonical(other.Path)
			if err != nil {
				folder = filepath.Clean(other.Path)
			}
			others[source.Remote] = folder
		}
	}
	return CheckSourceDisjoint(doanRoot, userData, others, mapping.Remote, candidate), nil
}

// MappedSourceFolders returns the folders of sources, by remote, that a new link must not overlap.
func MappedSourceFolders(sources []*SourceInfo, except string) map[string]string {
	folders := map[string]string{}
	for _, source := range sources {
		if source.Remote != except && source.Path != "" && (source.State == "mapped" || source.State == "mismatch") {
			folders[source.Remote] = source.Path
		}
	}
	return folders
}
