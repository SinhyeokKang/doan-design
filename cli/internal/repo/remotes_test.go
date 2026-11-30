package repo

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSharedRemoteFixtures(t *testing.T) {
	data, err := os.ReadFile("../../../schema/fixtures/git-remote/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures struct {
		Reads []struct {
			Name, Root, Reason string
			Files              map[string]string
			OK, Uncertain      bool
			URLs               []string
		}
		Normalization []struct{ URL, Remote string }
	}
	if err := json.Unmarshal(data, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, f := range fixtures.Reads {
		t.Run(f.Name, func(t *testing.T) {
			temp := t.TempDir()
			for path, text := range f.Files {
				put(t, temp, path, text)
			}
			got := ReadGitRemotes(filepath.Join(temp, f.Root), filepath.Join(temp, "home"))
			if got.OK != f.OK || got.Reason != f.Reason || got.Uncertain != f.Uncertain || !reflect.DeepEqual(got.URLs, f.URLs) {
				t.Fatalf("got %+v; want ok=%v reason=%s urls=%v uncertain=%v", got, f.OK, f.Reason, f.URLs, f.Uncertain)
			}
		})
	}
	for _, f := range fixtures.Normalization {
		t.Run(f.URL, func(t *testing.T) {
			if got := normalizeRemote(f.URL); got != f.Remote {
				t.Fatalf("got %q, want %q", got, f.Remote)
			}
		})
	}
}

func TestReadGitRemotesEmptyHomeMarksHomeIncludeUncertain(t *testing.T) {
	temp := t.TempDir()
	put(t, temp, ".git/config", "[include]\n\tpath = ~/.gitconfig-extra\n[remote \"origin\"]\n\turl = https://github.com/acme/studio\n")
	got := ReadGitRemotes(temp, "")
	if !got.OK || !got.Uncertain || !reflect.DeepEqual(got.URLs, []string{"https://github.com/acme/studio"}) {
		t.Fatalf("got %+v; want ok=true uncertain=true urls=[https://github.com/acme/studio]", got)
	}
}
