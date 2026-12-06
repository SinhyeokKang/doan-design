package cli

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// The socket's connection contract caps a line at the same size in both languages: the app's LINE_LIMIT for a request,
// the CLI's maxResponseLine for a reply. Reading the app's source keeps the two from drifting.
func TestLineLimitMatchesApp(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "app", "src", "main", "runtime.ts"))
	if err != nil {
		t.Fatal(err)
	}
	match := regexp.MustCompile(`(?m)^const LINE_LIMIT = ([0-9]+(?: \* [0-9]+)*);$`).FindSubmatch(data)
	if match == nil {
		t.Fatal("runtime.ts has no `const LINE_LIMIT = <n> [* <n>]...;` line")
	}
	got := 1
	for _, factor := range strings.Split(string(match[1]), " * ") {
		n, err := strconv.Atoi(factor)
		if err != nil {
			t.Fatal(err)
		}
		got *= n
	}
	if got != maxResponseLine {
		t.Fatalf("app LINE_LIMIT %d, maxResponseLine %d", got, maxResponseLine)
	}
}
