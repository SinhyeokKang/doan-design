package cli

import (
	"bytes"
	"strings"
	"testing"
)

// Git for Windows checks files out with CRLF by default (core.autocrlf), so a canvas, stylesheet or config saved that
// way must read exactly as its LF copy: same findings, same lines, same listing.
func TestCheckAndLsReadCRLFFilesAsTheirLFCopies(t *testing.T) {
	files := map[string]string{
		".doan/config.json":       "{\n  \"v\": 1,\n  \"tokenCss\": \"tokens/missing.css\",\n  \"serve\": [\".env\"]\n}\n",
		".doan/assets/shared.css": "@import \"deep.css\";\n.x {\n  color: var(--brand);\n  background: #123456;\n}\n",
		".doan/assets/deep.css":   ".y {\n  color: var(--deep);\n}\n",
		".doan/canvases/a.html": "<!doctype html>\n<html>\n<head>\n  <meta name=\"doan:canvas\" content=\"alpha\">\n  <meta name=\"doan:width\" content=\"800\">\n" +
			"  <title>Alpha</title>\n  <link rel=\"stylesheet\" href=\"../assets/shared.css\">\n  <style>\n    .z { color: var(--missing); }\n  </style>\n</head>\n" +
			"<body>\n  <div data-doan-frame=\"main\" data-doan-title=\"Main\">\n    <p>One</p>\n  </div>\n" +
			"  <div data-doan-frame=\"main\" data-doan-title=\"Again\"></div>\n  <img src=\"../assets/gone.png\">\n</body>\n</html>\n",
		".doan/canvases/b.html": "<head>\n<meta name=\"doan:canvas\" content=\"beta\">\n<meta name=\"doan:width\" content=\"800\">\n</head>\n" +
			"<style>\n.w {\n  box-shadow:\n    0 1px 2px var(--shadow),\n    0 0 0 1px #abcdef;\n}\n</style>\n" +
			"<body>\n<div data-doan-frame=\"home\" data-doan-title=\"Home\nscreen\">\n</div>\n" +
			"<div data-doan-frame=\"home\" data-doan-title=\"Two\nlines\"></div>\n</body>\n",
		".doan/ds/tokens.html": "<head>\n<meta name=\"doan:canvas\" content=\"tokens\">\n<meta name=\"doan:width\" content=\"800\">\n" +
			"<style>\n:root {\n  --brand: red;\n}\n</style>\n</head>\n<body>\n<div data-doan-frame=\"colors\" data-doan-title=\"Colors\"></div>\n</body>\n",
	}
	run := func(newline string) map[string]string {
		root := initialized(t)
		for path, body := range files {
			putFile(t, root, path, strings.ReplaceAll(body, "\n", newline))
		}
		out := map[string]string{}
		for _, args := range [][]string{{"check", "--json"}, {"check"}, {"ls", "--json"}, {"ls"}} {
			var stdout, stderr bytes.Buffer
			code := Run(append(args, "--repo", root), strings.NewReader(""), &stdout, &stderr)
			out[strings.Join(args, " ")] = strings.ReplaceAll(stdout.String()+stderr.String(), root, "<root>") + "\nexit " + string(rune('0'+code))
		}
		return out
	}
	lf, crlf := run("\n"), run("\r\n")
	for cmd, want := range lf {
		if crlf[cmd] != want {
			t.Errorf("%s differs with CRLF\nLF:\n%s\nCRLF:\n%s", cmd, want, crlf[cmd])
		}
	}
	if !strings.Contains(lf["check --json"], "missing") {
		t.Fatalf("the fixture produced no findings to compare:\n%s", lf["check --json"])
	}
}
