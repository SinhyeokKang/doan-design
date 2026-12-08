package repo

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/sys/unix"
)

// URLs may contain credentials; callers expose only normalizeRemote's identity.
type RemoteRead struct {
	OK        bool
	URLs      []string
	Uncertain bool
	Reason    string
}

type remoteItem struct {
	kind, value string
	conditional bool
}

var sectionName = regexp.MustCompile(`^[A-Za-z0-9.-]+`)
var configKey = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9-]*`)

// This follows the app's read-only Git config parser, including its uncertainty for
// conditional includes and rewrites. Neither reader executes Git or repository helpers.
func parseRemotes(text string) ([]remoteItem, bool) {
	items := []remoteItem{}
	section, hasSub := "", false
	i := 0
	at := func(n int) byte {
		if i+n >= len(text) {
			return 0
		}
		return text[i+n]
	}
	comment := func() {
		for i < len(text) && at(0) != '\n' {
			i++
		}
	}
	for i < len(text) {
		c := at(0)
		if strings.ContainsRune(" \t\r\n", rune(c)) {
			i++
			continue
		}
		if c == '#' || c == ';' {
			comment()
			continue
		}
		if c == '[' {
			i++
			name := sectionName.FindString(text[i:])
			i += len(name)
			if name == "" {
				return nil, false
			}
			hasSub = false
			if at(0) == ']' {
				parts := strings.SplitN(strings.ToLower(name), ".", 2)
				section = parts[0]
				if len(parts) == 2 {
					hasSub = true
				}
				i++
				continue
			}
			if strings.Contains(name, ".") {
				return nil, false
			}
			for at(0) == ' ' || at(0) == '\t' {
				i++
			}
			if at(0) != '"' {
				return nil, false
			}
			i++
			for {
				s := at(0)
				if i >= len(text) || s == '\n' {
					return nil, false
				}
				if s == '"' {
					i++
					break
				}
				if s == '\\' {
					if i+1 >= len(text) || at(1) == '\n' {
						return nil, false
					}
					i += 2
					continue
				}
				i++
			}
			if at(0) != ']' {
				return nil, false
			}
			i++
			section, hasSub = strings.ToLower(name), true
			continue
		}
		key := configKey.FindString(text[i:])
		if key == "" || section == "" {
			return nil, false
		}
		i += len(key)
		key = strings.ToLower(key)
		for at(0) == ' ' || at(0) == '\t' {
			i++
		}
		value := "true"
		if at(0) == '=' {
			i++
			for at(0) == ' ' || at(0) == '\t' {
				i++
			}
			var b strings.Builder
			space := ""
			quoted := false
			for {
				v := at(0)
				if i >= len(text) || v == '\n' {
					if quoted {
						return nil, false
					}
					break
				}
				if !quoted && (v == '#' || v == ';') {
					comment()
					break
				}
				if v == '\\' {
					n := at(1)
					if n == '\n' {
						i += 2
						continue
					}
					if n == '\r' && at(2) == '\n' {
						i += 3
						continue
					}
					escapes := map[byte]byte{'n': '\n', 't': '\t', 'b': '\b', '\\': '\\', '"': '"'}
					escaped, ok := escapes[n]
					if !ok {
						return nil, false
					}
					b.WriteString(space)
					b.WriteByte(escaped)
					space = ""
					i += 2
					continue
				}
				if v == '"' {
					quoted = !quoted
					b.WriteString(space)
					space = ""
					i++
					continue
				}
				if !quoted && (v == ' ' || v == '\t' || v == '\r') {
					space += string(v)
					i++
					continue
				}
				b.WriteString(space)
				b.WriteByte(v)
				space = ""
				i++
			}
			value = b.String()
		} else if i < len(text) && !strings.ContainsRune("\n\r#;", rune(at(0))) {
			return nil, false
		}
		switch {
		case section == "remote" && hasSub && key == "url":
			items = append(items, remoteItem{kind: "remote", value: value})
		case section == "extensions" && !hasSub && key == "worktreeconfig":
			switch strings.ToLower(value) {
			case "false", "no", "off", "0", "":
			default:
				items = append(items, remoteItem{kind: "unsupported"})
			}
		case section == "url" && hasSub && (key == "insteadof" || key == "pushinsteadof"):
			items = append(items, remoteItem{kind: "unsupported"})
		case (section == "include" && !hasSub || section == "includeif") && key == "path":
			items = append(items, remoteItem{kind: "include", value: value, conditional: section == "includeif"})
		}
	}
	return items, true
}

func readRemoteFile(path string) (string, error) {
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		return "", err
	}
	f := os.NewFile(uintptr(fd), path)
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	const limit = 16 * 1024 * 1024
	if !info.Mode().IsRegular() || info.Size() > limit {
		return "", errors.New("Git config is not a regular bounded file")
	}
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return "", err
	}
	if len(b) > limit {
		return "", errors.New("Git config exceeds the read limit")
	}
	return string(b), nil
}

func ReadGitRemotes(root, home string) RemoteRead {
	result := RemoteRead{URLs: []string{}}
	if _, err := os.Lstat(filepath.Join(root, ".git")); err != nil {
		result.Reason = "unreadable"
		if os.IsNotExist(err) {
			if info, e := os.Stat(root); e == nil && info.IsDir() {
				result.Reason = "not_repository"
			}
		}
		return result
	}
	loc, err := gitLocation(root, "")
	if err != nil {
		result.Reason = "unreadable"
		return result
	}
	config := filepath.Join(loc.common, "config")
	text, err := readRemoteFile(config)
	if err != nil {
		result.Reason = "unreadable"
		return result
	}
	items, ok := parseRemotes(text)
	if !ok {
		result.Reason = "unreadable"
		return result
	}
	result.OK = true
	reads := 0
	var walk func(string, []remoteItem, []string)
	walk = func(file string, items []remoteItem, chain []string) {
		for _, item := range items {
			if item.kind == "remote" {
				result.URLs = append(result.URLs, item.value)
				continue
			}
			if item.kind == "unsupported" || item.conditional || (strings.HasPrefix(item.value, "~") && !strings.HasPrefix(item.value, "~/")) {
				result.Uncertain = true
				continue
			}
			path := item.value
			if strings.HasPrefix(path, "~/") {
				if home == "" {
					result.Uncertain = true
					continue
				}
				path = filepath.Join(home, path[2:])
			} else if !filepath.IsAbs(path) {
				path = filepath.Join(filepath.Dir(file), path)
			}
			path = filepath.Clean(path)
			cycle := false
			for _, p := range chain {
				if p == path {
					cycle = true
				}
			}
			if len(chain) >= 10 || reads >= 64 || cycle {
				result.Uncertain = true
				continue
			}
			reads++
			text, err := readRemoteFile(path)
			if err != nil {
				if !os.IsNotExist(err) {
					result.Uncertain = true
				}
				continue
			}
			nested, ok := parseRemotes(text)
			if !ok {
				result.Uncertain = true
				continue
			}
			walk(path, nested, append(append([]string{}, chain...), path))
		}
	}
	walk(config, items, []string{config})
	return result
}

// No (?i): Go folds non-ASCII letters such as U+017F to ASCII, which the app's /i pattern does not.
var remoteScheme = regexp.MustCompile(`^([Hh][Tt][Tt][Pp][Ss]?|[Gg][Ii][Tt]|[Ss][Ss][Hh])://(?:[^@/]+@)?([^/]*)/(.*)$`)
var remoteSCP = regexp.MustCompile(`^[^@/:]+@([^:/]*):(.*)$`)
var remoteOwner = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$`)
var remoteName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)

func normalizeRemote(raw string) string {
	host, rest := "", ""
	if m := remoteScheme.FindStringSubmatch(raw); m != nil {
		host, rest = asciiLower(m[2]), m[3]
		switch asciiLower(m[1]) {
		case "https":
			host = strings.TrimSuffix(host, ":443")
		case "ssh":
			host = strings.TrimSuffix(host, ":22")
		}
	} else if m := remoteSCP.FindStringSubmatch(raw); m != nil {
		host, rest = asciiLower(m[1]), m[2]
	}
	if host != "github.com" {
		return ""
	}
	return GitHubIdentity(strings.TrimSuffix(strings.TrimSuffix(rest, "/"), ".git"))
}

// GitHubIdentity converts an owner/repository pair to the source config identity.
func GitHubIdentity(pair string) string {
	owner, name, ok := strings.Cut(pair, "/")
	if !ok || !remoteOwner.MatchString(owner) || !remoteName.MatchString(name) || name == "." || name == ".." {
		return ""
	}
	return "github.com/" + strings.ToLower(owner) + "/" + strings.ToLower(name)
}
