package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// sortFolderPath and sortCanvasName are app-socket.v9's and v12's path rule: a group directory or a folder below it,
// with the segment rule of canvasPathRule, and not a name ending in .html (a canvas). A test holds both to the schema.
var (
	sortFolderPath = regexp.MustCompile(`^\.doan/(canvases|ds)(/[^/.][^/]*)*$`)
	sortCanvasName = regexp.MustCompile(`\.html$`)
)

func sortWirePath(path string) bool {
	return sortFolderPath.MatchString(path) && !sortCanvasName.MatchString(path)
}

// sortQuery is what a reply is read against: the protocol asked, the folder the request named and the order it set,
// "" for a read.
type sortQuery struct {
	v                 int
	root, path, order string
}

func sortInput(args []string) (path, order string, failure *Error) {
	if len(args) != 1 && len(args) != 2 {
		return "", "", usageError("Expected sort <group or folder path> [name|name-desc|edited]")
	}
	if len(args) == 2 {
		if args[1] != "name" && args[1] != "name-desc" && args[1] != "edited" {
			return "", "", usageError("The order must be name, name-desc or edited; leave it out to read the current order")
		}
		order = args[1]
	}
	return args[0], order, nil
}

func sortPathRefusal(path string) error {
	return fmt.Errorf("Expected .doan/ds, .doan/canvases or a folder inside either, with no folder name starting with a dot and no .html name: %s", path)
}

// sortTarget judges the path as typed, never cleaned, so `..` or `//` cannot name another folder; it drops one leading
// `./` or trailing slash, and an absolute path finds the root by stat (belowRoot). folder_not_found is the app's answer.
func sortTarget(root, path string) (string, error) {
	given := path
	path = strings.TrimSuffix(path, "/")
	if !filepath.IsAbs(path) {
		if relative := strings.TrimPrefix(path, "./"); sortWirePath(relative) {
			return relative, nil
		}
		return "", sortPathRefusal(given)
	}
	if filepath.Clean(path) != path {
		return "", sortPathRefusal(given)
	}
	suffix, err := belowRoot(root, path)
	if err != nil {
		return "", err
	}
	if relative := filepath.ToSlash(suffix); suffix != "" && sortWirePath(relative) {
		return relative, nil
	}
	return "", sortPathRefusal(given)
}

// sortRequest builds the query's request without the token, which exchange adds; no order reads.
func sortRequest(query sortQuery) map[string]any {
	request := map[string]any{"v": query.v, "root": query.root, "path": query.path}
	if query.order != "" {
		request["order"] = query.order
	}
	return request
}

// earlierAppRefusal is an earlier app answering a newer request (sort v12, render v13) on its v1 path, exactly as the
// shared v1-bad-request fixtures; only this reply lets the CLI ask again over the older version, since any other answer,
// a v1 bad_request with another message included, may follow a change the app already made.
func earlierAppRefusal(line []byte) bool {
	var value any
	if json.Unmarshal(line, &value) != nil || formats.ValidateSocketResponse(value) != nil {
		return false
	}
	reply, _ := value.(map[string]any)["error"].(map[string]any)
	return reply != nil && reply["code"] == "bad_request" && reply["message"] == "The request is not an app-socket v1 request."
}

// sortFailure builds guidance in Go per code; only busy and not_ready keep the app's message (see sortReply). Unlike
// openFailure's, no step runs `doan open` again.
func sortFailure(code, message string) *Error {
	steps := map[string][]string{
		"app_not_running":       unreachableSteps("`doan sort`"),
		"app_protocol_mismatch": {"Ask the user to update Doan and the doan CLI to matching versions"},
		"project_not_open":      notOpenSteps(", then to ask again"),
		"folder_not_found":      {"Tell the user Doan's sidebar shows no such folder (a folder shows only while a canvas is inside it); check the path with `doan ls`"},
		"not_ready":             {"Wait a few seconds and run the same `doan sort` once more; if it still fails, tell the user what the message says and run it again only when they ask again"},
		"busy":                  {"Tell the user what Doan is waiting for (see the message) and ask them to finish it; run `doan sort` again only when they ask again"},
	}[code]
	return &Error{Code: code, Message: message, NextSteps: steps}
}

// sortReply turns one reply line of the query's protocol into the command result; any other numeric v, an earlier app's
// v1 bad_request or a later app's v12 answer to a v9 read included, is another protocol. A change must come back with
// the order it asked for.
func sortReply(line []byte, query sortQuery, secrets []string) (map[string]any, *Error) {
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var value, extra any
	if decoder.Decode(&value) != nil || decoder.Decode(&extra) != io.EOF {
		return nil, internal(errors.New("Doan sent a response that is not one JSON value"))
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return nil, internal(errors.New("Doan sent a response that is not a JSON object"))
	}
	if n, ok := obj["v"].(json.Number); ok {
		if v, err := n.Float64(); err != nil || v != float64(query.v) {
			return nil, sortFailure("app_protocol_mismatch", "Doan answered with another protocol version")
		}
		obj["v"] = float64(query.v)
	}
	validate := formats.ValidateSortV12Response
	if query.v == 9 {
		validate = formats.ValidateSortResponse
	}
	if validate(obj) != nil {
		return nil, internal(fmt.Errorf("Doan sent a response that does not match app-socket v%d", query.v))
	}
	if !withoutSecrets(obj, secrets) {
		return nil, internal(errors.New("Doan sent a response that names its runtime token or file"))
	}
	if obj["ok"] == true {
		if query.order != "" && obj["order"] != query.order {
			return nil, internal(errors.New("Doan sent an order that does not fit the request"))
		}
		return map[string]any{"order": obj["order"], "own": obj["own"]}, nil
	}
	reply := obj["error"].(map[string]any)
	switch code := reply["code"].(string); code {
	case "bad_token":
		// The runtime file outlived the app that wrote it; v9 and v12 take a conversation's token too, so this is no refusal.
		return nil, sortFailure("app_not_running", "Doan rejected the token in its runtime file")
	case "bad_request":
		return nil, internal(errors.New("Doan rejected the sort request as malformed"))
	case "project_not_open":
		return nil, sortFailure(code, notOpenMessage(query.root))
	case "folder_not_found":
		return nil, sortFailure(code, "Doan's sidebar has no folder "+query.path+" in "+quoteName(filepath.Base(query.root)))
	default:
		// busy and not_ready: the app names what blocks or what it is still doing, and its text is the only part that varies.
		message, _ := reply["message"].(string)
		if strings.TrimSpace(message) == "" {
			message = "Doan cannot change the sidebar sort right now"
		}
		return nil, sortFailure(code, message)
	}
}

// sortText is the line a person sees without --json; asked is the order the command set, "" for a read.
func sortText(path, asked, order string, own bool) string {
	word := map[string]string{"name": "name", "name-desc": "name (Z–A)", "edited": "last edited"}[order]
	if asked != "" {
		return "Sorted " + path + " by " + word + " in Doan's sidebar"
	}
	text := path + " is sorted by " + word + " in Doan's sidebar"
	if own {
		return text
	}
	if path == ".doan/ds" || path == ".doan/canvases" {
		return text + ", the default"
	}
	return text + ", following its parent"
}
