package cli

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

var renderDirPattern = regexp.MustCompile(`^render-[0-9a-f]{16}$`)

func renderOutputError(err error) *Error {
	failure := internal(err)
	if errors.Is(err, os.ErrPermission) {
		failure.Message = "Permission denied while writing the temporary PNG. If the conversation's permission mode restricts writes, switch to Accept edits or Full access and ask again. " + failure.Message
	}
	return failure
}

func renderOutputName(target string, number int) string {
	var name strings.Builder
	for _, r := range target {
		if r == '/' || r == ':' || unicode.IsControl(r) {
			r = '-'
		}
		if name.Len()+utf8.RuneLen(r) > 200 {
			break
		}
		name.WriteRune(r)
	}
	if name.Len() == 0 {
		name.WriteString("tile")
	}
	return fmt.Sprintf("%s-%d.png", name.String(), number)
}

func renderBase(tempDir string) (string, error) {
	tmp, err := filepath.EvalSymlinks(tempDir)
	if err != nil {
		return "", fmt.Errorf("Cannot use the temporary directory: %w", err)
	}
	if !filepath.IsAbs(tmp) {
		return "", errors.New("The temporary directory must be an absolute path")
	}
	base := filepath.Join(tmp, "doan-render")
	if err := validateRenderBase(base); err != nil {
		return "", err
	}
	return base, nil
}

func validateRenderBase(base string) error {
	parent := filepath.Dir(base)
	resolved, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return fmt.Errorf("Cannot use the temporary directory: %w", err)
	}
	if resolved != parent {
		return errors.New("Cannot write render output: the temporary directory changed")
	}

	// Session requests have no project root. Check the actual destination's ancestors even outside the caller's project.
	for dir := base; ; dir = filepath.Dir(dir) {
		for _, marker := range []string{".git", ".doan"} {
			_, err := os.Lstat(filepath.Join(dir, marker))
			if err == nil {
				return errors.New("Cannot write render output: the temporary directory is inside a repository")
			}
			if !os.IsNotExist(err) {
				return fmt.Errorf("Cannot inspect the temporary directory: %w", err)
			}
		}
		if filepath.Dir(dir) == dir {
			break
		}
	}
	info, err := os.Lstat(base)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || !ownedBy(info, os.Geteuid()) || info.Mode().Perm()&0022 != 0 {
		return errors.New("The render output directory must belong to this user and allow only its owner to write")
	}
	return nil
}

func pruneRenderDirs(base string, now time.Time) error {
	entries, e := os.ReadDir(base)
	if os.IsNotExist(e) {
		return nil
	}
	if e != nil {
		return e
	}
	for _, entry := range entries {
		if !entry.IsDir() || !renderDirPattern.MatchString(entry.Name()) {
			continue
		}
		info, e := entry.Info()
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			return e
		}
		if ownedBy(info, os.Geteuid()) && now.Sub(info.ModTime()) > time.Hour {
			if e = os.RemoveAll(filepath.Join(base, entry.Name())); e != nil {
				return e
			}
		}
	}
	return nil
}

// Subscribe before creating the directory. A signal or a failed transfer removes only this invocation's files.
func withRenderDir(base string, write func(string) *Error) *Error {
	if e := validateRenderBase(base); e != nil {
		return internal(e)
	}
	if e := os.Mkdir(base, 0700); e != nil && !os.IsExist(e) {
		return renderOutputError(e)
	}
	if e := validateRenderBase(base); e != nil {
		return internal(e)
	}
	ch := make(chan os.Signal, 1)
	signal.Notify(ch, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(ch)
	var dir string
	for {
		var suffix [8]byte
		if _, e := rand.Read(suffix[:]); e != nil {
			return internal(e)
		}
		dir = filepath.Join(base, "render-"+hex.EncodeToString(suffix[:]))
		err := os.Mkdir(dir, 0700)
		if os.IsExist(err) {
			continue
		}
		if err != nil {
			return renderOutputError(err)
		}
		break
	}
	finished, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case sig := <-ch:
			if err := os.RemoveAll(dir); err != nil {
				fmt.Fprintln(os.Stderr, err)
			}
			os.Exit(128 + int(sig.(syscall.Signal)))
		case <-finished:
		}
	}()
	failure := write(dir)
	signal.Stop(ch)
	close(finished)
	<-stopped
	if failure != nil {
		if e := os.RemoveAll(dir); e != nil {
			return internal(fmt.Errorf("%s. Cannot remove incomplete render output: %w", failure.Message, e))
		}
	}
	return failure
}
