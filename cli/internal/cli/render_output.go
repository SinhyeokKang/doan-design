package cli

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"image/png"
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
func checkPNG(data []byte, w, h int) error {
	cfg, e := png.DecodeConfig(bytes.NewReader(data))
	if e != nil {
		return e
	}
	if cfg.Width != w || cfg.Height != h {
		return errors.New("PNG dimensions differ from the tile")
	}
	_, e = png.Decode(bytes.NewReader(data))
	return e
}
func renderBase() (string, error) {
	base, err := filepath.Abs(filepath.Join(os.TempDir(), "doan-render"))
	if err != nil {
		return "", err
	}
	info, err := os.Lstat(base)
	if os.IsNotExist(err) {
		return base, nil
	}
	if err != nil {
		return "", err
	}
	if !info.IsDir() || !ownedBy(info, os.Geteuid()) || info.Mode().Perm()&0022 != 0 {
		return "", errors.New("The render output directory must belong to this user and allow only its owner to write")
	}
	return base, nil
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
	if e := os.Mkdir(base, 0700); e != nil && !os.IsExist(e) {
		return internal(e)
	}
	if _, e := renderBase(); e != nil {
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
			return internal(err)
		}
		break
	}
	finished, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case sig := <-ch:
			os.RemoveAll(dir)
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
			return internal(e)
		}
	}
	return failure
}
