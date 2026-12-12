package canvas

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

func readFrameTree(t *testing.T, name string, into any) {
	t.Helper()
	data, err := os.ReadFile("../../../schema/fixtures/frame-tree/" + name)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, into); err != nil {
		t.Fatal(err)
	}
}

func TestFrameNumbersFixture(t *testing.T) {
	var fx struct {
		Cases []struct {
			Name    string
			Parents []*int
			Cap     int
			Numbers []string
			Depths  []int
		}
	}
	readFrameTree(t, "number-cases.json", &fx)
	if len(fx.Cases) == 0 {
		t.Fatal("no fixtures")
	}
	for _, tt := range fx.Cases {
		t.Run(tt.Name, func(t *testing.T) {
			parents := tt.Parents
			if tt.Cap > 0 {
				parents = parents[:tt.Cap]
			}
			got := FrameNumbers(parents)
			if !reflect.DeepEqual(got, tt.Numbers) {
				t.Fatalf("numbers %q, want %q", got, tt.Numbers)
			}
			// Numbers depend only on earlier frames, so the app's capped list and the uncapped ls agree.
			if uncut := FrameNumbers(tt.Parents)[:len(parents)]; !reflect.DeepEqual(uncut, tt.Numbers) {
				t.Fatalf("uncut numbers cut to %d: %q, want %q", len(parents), uncut, tt.Numbers)
			}
			for i, n := range got {
				if d := strings.Count(n, "."); d != tt.Depths[i] {
					t.Fatalf("frame %d number %q has depth %d, want %d", i, n, d, tt.Depths[i])
				}
			}
		})
	}
}

func TestParseFrameParentsFixture(t *testing.T) {
	type frame struct {
		ID     string
		Parent *int
	}
	var fx struct {
		Cases []struct {
			Name, HTML string
			Frames     []frame
		}
	}
	readFrameTree(t, "html-cases.json", &fx)
	if len(fx.Cases) == 0 {
		t.Fatal("no fixtures")
	}
	for _, tt := range fx.Cases {
		t.Run(tt.Name, func(t *testing.T) {
			doc := []byte(`<head></head><body>` + tt.HTML + `</body>`)
			full, err := Parse(".doan/canvases/a.html", doc)
			if err != nil {
				t.Fatal(err)
			}
			listing, err := ParseListing(".doan/canvases/a.html", doc)
			if err != nil {
				t.Fatal(err)
			}
			want := append([]frame{}, tt.Frames...)
			parents := []*int{}
			for _, f := range want {
				parents = append(parents, f.Parent)
			}
			numbers := FrameNumbers(parents)
			for name, c := range map[string]Canvas{"Parse": full, "ParseListing": listing} {
				got := []frame{}
				gotNumbers := []string{}
				for _, f := range c.Frames {
					got = append(got, frame{f.ID, f.Parent})
					gotNumbers = append(gotNumbers, f.Number)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("%s frames %s, want %s", name, frameTreeJSON(got), frameTreeJSON(want))
				}
				if !reflect.DeepEqual(gotNumbers, numbers) {
					t.Fatalf("%s numbers %q, want %q", name, gotNumbers, numbers)
				}
			}
		})
	}
}

func frameTreeJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
