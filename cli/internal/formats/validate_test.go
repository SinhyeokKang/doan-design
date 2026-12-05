package formats

import (
	"bytes"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

func fixtureFiles(t *testing.T, name, validity string) []string {
	t.Helper()
	directory := filepath.Join("..", "..", "..", "schema", "fixtures", filepath.FromSlash(name), validity)
	files, err := filepath.Glob(filepath.Join(directory, "*.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatalf("no fixtures in %s", directory)
	}
	return files
}

func readJSON(t *testing.T, file string) any {
	t.Helper()
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestValidationFixtures(t *testing.T) {
	groups := []struct {
		name     string
		validate func(any) error
	}{
		{"control-auth-v1/request", ValidateControlRequest},
		{"control-auth-v1/response", ValidateControlResponse},
		{"config", ValidateConfig},
		{"config-v2", ValidateConfig},
		{"config-v3", ValidateConfig},
		{"cli-envelope", ValidateEnvelope},
		{"runtime", ValidateRuntimeFile},
		{"sessions", ValidateSessionRecord},
		{"app-socket/request", ValidateSocketRequest},
		{"app-socket/response", ValidateSocketResponse},
		{"app-socket/selection", ValidateSelection},
		{"app-socket-v2/request", ValidateOnboardingRequest},
		{"app-socket-v2/response", ValidateOnboardingResponse},
		{"app-socket-v3/request", ValidateWorkRequest},
		{"app-socket-v3/response", ValidateWorkResponse},
		{"app-socket-v4/request", ValidateOpenRequest},
		{"app-socket-v4/response", ValidateOpenResponse},
		{"app-socket-v5/request", ValidateHandoffRequest},
		{"app-socket-v5/response", ValidateHandoffResponse},
		{"app-socket-v6/request", ValidatePrototypeRequest},
		{"app-socket-v6/response", ValidatePrototypeResponse},
		{"app-socket-v7/request", ValidateRemoveRequest},
		{"app-socket-v7/response", ValidateRemoveResponse},
		{"app-socket-v8/request", ValidateSendRequest},
		{"app-socket-v8/response", ValidateSendResponse},
		{"app-socket-v9/request", ValidateSortRequest},
		{"app-socket-v9/response", ValidateSortResponse},
		{"app-socket-v10/request", ValidateRenderRequest},
		{"app-socket-v10/response", ValidateRenderResponse},
		{"app-socket-v11/request", ValidateRenderCheckRequest},
		{"app-socket-v11/response", ValidateRenderCheckResponse},
		{"app-socket-v12/request", ValidateSortV12Request},
		{"app-socket-v12/response", ValidateSortV12Response},
		{"app-socket-v13/request", ValidateRenderCheckV13Request},
		{"app-socket-v13/response", ValidateRenderCheckV13Response},
	}
	for _, group := range groups {
		for _, validity := range []string{"valid", "invalid"} {
			for _, file := range fixtureFiles(t, group.name, validity) {
				t.Run(group.name+"/"+validity+"/"+filepath.Base(file), func(t *testing.T) {
					err := group.validate(readJSON(t, file))
					if (err == nil) != (validity == "valid") {
						t.Fatalf("validation error = %v; want %s", err, validity)
					}
				})
			}
		}
	}
}

// A reply to a request without storage must stay readable by a client from before the storage field: its schema
// rejects unknown properties, so such a reply may carry no storage key and no .git/info/exclude label.
func TestStoragelessInspectionRepliesStayReadableByOlderClients(t *testing.T) {
	files, err := filepath.Glob(filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v2", "response", "valid", "*-storageless.json"))
	if err != nil || len(files) < 2 {
		t.Fatalf("storageless reply fixtures = %v, %v; want at least 2", files, err)
	}
	olderChanges := map[any]bool{".doan/config.json": true, ".doan/canvases/": true, ".gitattributes": true}
	check := func(file, where string, item map[string]any, pathKey string) {
		for key := range item {
			if key != pathKey && key != "changes" {
				t.Errorf("%s %s has key %q an older client rejects", filepath.Base(file), where, key)
			}
		}
		for _, change := range item["changes"].([]any) {
			if !olderChanges[change] {
				t.Errorf("%s %s lists %v, which an older client rejects", filepath.Base(file), where, change)
			}
		}
	}
	for _, file := range files {
		inspection := readJSON(t, file).(map[string]any)["result"].(map[string]any)["operation"].(map[string]any)["inspection"].(map[string]any)
		for _, candidate := range inspection["candidates"].([]any) {
			check(file, "candidate", candidate.(map[string]any), "path")
		}
		if clone, ok := inspection["clone"].(map[string]any); ok {
			check(file, "clone", clone, "destination")
		}
	}
}

func TestSocketProtocolsStayApart(t *testing.T) {
	pairs := []struct {
		kind   string
		v1, v2 func(any) error
	}{
		{"request", ValidateSocketRequest, ValidateOnboardingRequest},
		{"response", ValidateSocketResponse, ValidateOnboardingResponse},
	}
	for _, pair := range pairs {
		for _, file := range fixtureFiles(t, "app-socket/"+pair.kind, "valid") {
			if pair.v2(readJSON(t, file)) == nil {
				t.Errorf("v1 %s %s validates as v2", pair.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v2/"+pair.kind, "valid") {
			if pair.v1(readJSON(t, file)) == nil {
				t.Errorf("v2 %s %s validates as v1", pair.kind, filepath.Base(file))
			}
		}
	}
}

func TestWorkSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
	}
	for _, other := range others {
		v3 := ValidateWorkRequest
		if other.kind == "response" {
			v3 = ValidateWorkResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v3(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v3", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v3/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v3 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

func TestOpenSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
	}
	for _, other := range others {
		v4 := ValidateOpenRequest
		if other.kind == "response" {
			v4 = ValidateOpenResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v4(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v4", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v4/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v4 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

func TestHandoffSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
	}
	for _, other := range others {
		v5 := ValidateHandoffRequest
		if other.kind == "response" {
			v5 = ValidateHandoffResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v5(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v5", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v5/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v5 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

func TestSendSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"request", "v7", "app-socket-v7/request", ValidateRemoveRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
		{"response", "v7", "app-socket-v7/response", ValidateRemoveResponse},
	}
	for _, other := range others {
		v8 := ValidateSendRequest
		if other.kind == "response" {
			v8 = ValidateSendResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v8(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v8", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v8/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v8 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

func TestSortSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"request", "v7", "app-socket-v7/request", ValidateRemoveRequest},
		{"request", "v8", "app-socket-v8/request", ValidateSendRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
		{"response", "v7", "app-socket-v7/response", ValidateRemoveResponse},
		{"response", "v8", "app-socket-v8/response", ValidateSendResponse},
	}
	for _, other := range others {
		v9 := ValidateSortRequest
		if other.kind == "response" {
			v9 = ValidateSortResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v9(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v9", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v9/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v9 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
	// An earlier app answers v9 on its v1 path; no v9 reader takes that reply.
	reply := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v9", "response", "invalid", "v1-bad-request.json"))
	if ValidateSortResponse(reply) == nil || ValidateSocketResponse(reply) != nil {
		t.Error("v1-bad-request.json is not an earlier app's v1 bad_request")
	}
}

// v12 carries the order v9 cannot: no fixture of v1 to v11 reads as v12 and no v12 fixture reads as any of them, so a
// v12 reply to a v9 read reaches an earlier CLI as another protocol.
func TestSortV12SocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"request", "v7", "app-socket-v7/request", ValidateRemoveRequest},
		{"request", "v8", "app-socket-v8/request", ValidateSendRequest},
		{"request", "v9", "app-socket-v9/request", ValidateSortRequest},
		{"request", "v10", "app-socket-v10/request", ValidateRenderRequest},
		{"request", "v11", "app-socket-v11/request", ValidateRenderCheckRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
		{"response", "v7", "app-socket-v7/response", ValidateRemoveResponse},
		{"response", "v8", "app-socket-v8/response", ValidateSendResponse},
		{"response", "v9", "app-socket-v9/response", ValidateSortResponse},
		{"response", "v10", "app-socket-v10/response", ValidateRenderResponse},
		{"response", "v11", "app-socket-v11/response", ValidateRenderCheckResponse},
	}
	for _, other := range others {
		v12 := ValidateSortV12Request
		if other.kind == "response" {
			v12 = ValidateSortV12Response
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v12(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v12", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v12/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v12 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
	// An earlier app answers v12 on its v1 path; no v12 reader takes that reply.
	reply := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v12", "response", "invalid", "v1-bad-request.json"))
	if ValidateSortV12Response(reply) == nil || ValidateSocketResponse(reply) != nil {
		t.Error("v1-bad-request.json is not an earlier app's v1 bad_request")
	}
}

// v13 names the scale v11 cannot carry: no fixture of v1 to v12 reads as v13 and no v13 fixture reads as any of them, so
// an earlier CLI never takes a v13 reply and an earlier app's v1 refusal is the only answer the CLI retries over v11.
func TestRenderCheckV13SocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"request", "v7", "app-socket-v7/request", ValidateRemoveRequest},
		{"request", "v8", "app-socket-v8/request", ValidateSendRequest},
		{"request", "v9", "app-socket-v9/request", ValidateSortRequest},
		{"request", "v10", "app-socket-v10/request", ValidateRenderRequest},
		{"request", "v11", "app-socket-v11/request", ValidateRenderCheckRequest},
		{"request", "v12", "app-socket-v12/request", ValidateSortV12Request},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
		{"response", "v7", "app-socket-v7/response", ValidateRemoveResponse},
		{"response", "v8", "app-socket-v8/response", ValidateSendResponse},
		{"response", "v9", "app-socket-v9/response", ValidateSortResponse},
		{"response", "v10", "app-socket-v10/response", ValidateRenderResponse},
		{"response", "v11", "app-socket-v11/response", ValidateRenderCheckResponse},
		{"response", "v12", "app-socket-v12/response", ValidateSortV12Response},
	}
	for _, other := range others {
		v13 := ValidateRenderCheckV13Request
		if other.kind == "response" {
			v13 = ValidateRenderCheckV13Response
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v13(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v13", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v13/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v13 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
	reply := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v13", "response", "invalid", "v1-bad-request.json"))
	if ValidateRenderCheckV13Response(reply) == nil || ValidateSocketResponse(reply) != nil {
		t.Error("v1-bad-request.json is not an earlier app's v1 bad_request")
	}
}

func TestRenderSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"request", "v7", "app-socket-v7/request", ValidateRemoveRequest},
		{"request", "v8", "app-socket-v8/request", ValidateSendRequest},
		{"request", "v9", "app-socket-v9/request", ValidateSortRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
		{"response", "v7", "app-socket-v7/response", ValidateRemoveResponse},
		{"response", "v8", "app-socket-v8/response", ValidateSendResponse},
		{"response", "v9", "app-socket-v9/response", ValidateSortResponse},
	}
	for _, other := range others {
		v10 := ValidateRenderRequest
		if other.kind == "response" {
			v10 = ValidateRenderResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v10(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v10", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v10/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v10 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
	// An earlier app answers v10 on its v1 path; no v10 reader takes that reply.
	reply := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v10", "response", "invalid", "v1-bad-request.json"))
	if ValidateRenderResponse(reply) == nil || ValidateSocketResponse(reply) != nil {
		t.Error("v1-bad-request.json is not an earlier app's v1 bad_request")
	}
}

// The render chunk limit lives in the schema's data maxLength: base64 of 46,080 raw bytes, so a reply line with the
// largest chunk and offset stays under the 64 KiB socket line limit.
func TestRenderChunkLimit(t *testing.T) {
	var schemaDoc struct {
		Defs struct {
			Chunk struct {
				Properties struct {
					Data struct {
						MaxLength int `json:"maxLength"`
					} `json:"data"`
				} `json:"properties"`
			} `json:"chunkResponse"`
		} `json:"$defs"`
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v10.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &schemaDoc); err != nil {
		t.Fatal(err)
	}
	limit := schemaDoc.Defs.Chunk.Properties.Data.MaxLength
	if limit != 61440 || limit/4*3 != 46080 {
		t.Fatalf("data maxLength = %d; want 61440, the base64 of 46,080 bytes", limit)
	}
	line, err := json.Marshal(map[string]any{"v": 10, "ok": true, "offset": int64(1) << 53, "data": strings.Repeat("A", limit)})
	if err != nil {
		t.Fatal(err)
	}
	if len(line)+1 > 64*1024 {
		t.Fatalf("largest chunk reply is %d bytes with its newline; want at most 64 KiB", len(line)+1)
	}
	dir := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v10", "response")
	for _, c := range []struct {
		validity, name string
		length         int
	}{{"valid", "read-chunk-full.json", limit}, {"invalid", "chunk-over-limit.json", limit + 4}} {
		chunk := readJSON(t, filepath.Join(dir, c.validity, c.name)).(map[string]any)["data"].(string)
		if len(chunk) != c.length {
			t.Errorf("%s data is %d characters; want %d", c.name, len(chunk), c.length)
		}
	}
}

// A CLI from before chain_one and chain_limit reads them as a schema failure (internal_error, exit 1): the v5
// enum it compiled lacks them. This pins that the current v5 differs from that enum only by the two codes.
func TestEarlierHandoffSchemaRejectsChainRefusals(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v5.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	var document map[string]any
	if err := json.Unmarshal(data, &document); err != nil {
		t.Fatal(err)
	}
	codes := document["$defs"].(map[string]any)["errorCode"].(map[string]any)["enum"].([]any)
	var earlier []any
	for _, code := range codes {
		if code != "chain_one" && code != "chain_limit" {
			earlier = append(earlier, code)
		}
	}
	if len(earlier) != len(codes)-2 || len(earlier) != 11 {
		t.Fatalf("v5 enum without the chain codes has %d codes; want the 11 of the earlier schema", len(earlier))
	}
	document["$defs"].(map[string]any)["errorCode"].(map[string]any)["enum"] = earlier
	earlierSchema, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	compiler := jsonschema.NewCompiler()
	compiler.UseLoader(refusingLoader{})
	parsed, err := jsonschema.UnmarshalJSON(bytes.NewReader(earlierSchema))
	if err != nil {
		t.Fatal(err)
	}
	const url = schemaBase + "earlier-app-socket.v5.schema.json"
	if err := compiler.AddResource(url, parsed); err != nil {
		t.Fatal(err)
	}
	earlierResponse, err := compiler.Compile(url + "#/$defs/response")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"error-chain-one.json", "error-chain-limit.json"} {
		reply := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v5", "response", "valid", name))
		if earlierResponse.Validate(reply) == nil {
			t.Errorf("the earlier v5 schema accepts %s", name)
		}
		if err := ValidateHandoffResponse(reply); err != nil {
			t.Errorf("the current v5 schema refuses %s: %v", name, err)
		}
	}
}

// v8 repeats v5's refusal codes by value; the schemas share nothing, so a code added to one must be added to the other.
func TestSendRefusalCodesAreHandoffs(t *testing.T) {
	codes := func(file string) []string {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", file))
		if err != nil {
			t.Fatal(err)
		}
		var document struct {
			Defs struct {
				ErrorCode struct {
					Enum []string `json:"enum"`
				} `json:"errorCode"`
			} `json:"$defs"`
		}
		if err := json.Unmarshal(data, &document); err != nil {
			t.Fatal(err)
		}
		return document.Defs.ErrorCode.Enum
	}
	v5, v8 := codes("app-socket.v5.schema.json"), codes("app-socket.v8.schema.json")
	if len(v5) == 0 || !reflect.DeepEqual(v5, v8) {
		t.Errorf("v8 errorCode = %v; want v5's %v", v8, v5)
	}
}

func TestPrototypeSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
	}
	for _, other := range others {
		v6 := ValidatePrototypeRequest
		if other.kind == "response" {
			v6 = ValidatePrototypeResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v6(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v6", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v6/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v6 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

func TestRemoveSocketStaysApart(t *testing.T) {
	others := []struct {
		kind, label, dir string
		validate         func(any) error
	}{
		{"request", "v1", "app-socket/request", ValidateSocketRequest},
		{"request", "v2", "app-socket-v2/request", ValidateOnboardingRequest},
		{"request", "v3", "app-socket-v3/request", ValidateWorkRequest},
		{"request", "v4", "app-socket-v4/request", ValidateOpenRequest},
		{"request", "v5", "app-socket-v5/request", ValidateHandoffRequest},
		{"request", "v6", "app-socket-v6/request", ValidatePrototypeRequest},
		{"response", "v1", "app-socket/response", ValidateSocketResponse},
		{"response", "v2", "app-socket-v2/response", ValidateOnboardingResponse},
		{"response", "v3", "app-socket-v3/response", ValidateWorkResponse},
		{"response", "v4", "app-socket-v4/response", ValidateOpenResponse},
		{"response", "v5", "app-socket-v5/response", ValidateHandoffResponse},
		{"response", "v6", "app-socket-v6/response", ValidatePrototypeResponse},
	}
	for _, other := range others {
		v7 := ValidateRemoveRequest
		if other.kind == "response" {
			v7 = ValidateRemoveResponse
		}
		for _, file := range fixtureFiles(t, other.dir, "valid") {
			if v7(readJSON(t, file)) == nil {
				t.Errorf("%s %s %s validates as v7", other.label, other.kind, filepath.Base(file))
			}
		}
		for _, file := range fixtureFiles(t, "app-socket-v7/"+other.kind, "valid") {
			if other.validate(readJSON(t, file)) == nil {
				t.Errorf("v7 %s %s validates as %s", other.kind, filepath.Base(file), other.label)
			}
		}
	}
}

// The schema counts a frame id in code points, while the app and the injected prototype script count UTF-16 units,
// so the boundary fixtures must sit on each side of both counts for the CLI's own UTF-16 check to be meaningful.
func TestPrototypeFrameBoundaryFixtures(t *testing.T) {
	cases := []struct {
		validity, name         string
		codePoints, utf16Units int
	}{
		{"valid", "frame-200.json", 200, 200},
		{"valid", "frame-200-astral.json", 200, 400},
		{"invalid", "frame-201.json", 201, 201},
		{"invalid", "frame-201-astral.json", 201, 402},
	}
	for _, c := range cases {
		file := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v6", "request", c.validity, c.name)
		frame := readJSON(t, file).(map[string]any)["frame"].(string)
		if got := utf8.RuneCountInString(frame); got != c.codePoints {
			t.Errorf("%s: %d code points; want %d", c.name, got, c.codePoints)
		}
		if got := len(utf16.Encode([]rune(frame))); got != c.utf16Units {
			t.Errorf("%s: %d UTF-16 units; want %d", c.name, got, c.utf16Units)
		}
	}
}

// The v6 mark pattern must be the convention 14 grammar that the Go parser, the app and the injected script carry.
func TestPrototypeMarkFollowsSharedCases(t *testing.T) {
	var cases struct {
		Values []struct {
			Name  string `json:"name"`
			Value string `json:"value"`
			Valid bool   `json:"valid"`
		} `json:"values"`
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "prototype-mark", "cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases.Values) == 0 {
		t.Fatal("no mark values")
	}
	base := readJSON(t, filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v6", "request", "valid", "play.json")).(map[string]any)
	for _, c := range cases.Values {
		request := map[string]any{}
		for key, value := range base {
			request[key] = value
		}
		request["mark"] = c.Value
		if err := ValidatePrototypeRequest(request); (err == nil) != c.Valid {
			t.Errorf("%s (%q): validation error = %v; want valid %v", c.Name, c.Value, err, c.Valid)
		}
	}
}

// HANDOFF_TEXT_LIMIT lives in the schema's maxLength. A code point serializes to at most 6 bytes in JSON (U+2028 as \u2028, '<' escaped by json.Marshal), so the limit must leave headroom under the 64 KiB socket line limit.
func TestHandoffTextLimit(t *testing.T) {
	var schemaDoc struct {
		Defs struct {
			Request struct {
				Properties struct {
					Text struct {
						MaxLength int `json:"maxLength"`
					} `json:"text"`
				} `json:"properties"`
			} `json:"request"`
		} `json:"$defs"`
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v5.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &schemaDoc); err != nil {
		t.Fatal(err)
	}
	limit := schemaDoc.Defs.Request.Properties.Text.MaxLength
	if limit != 10000 {
		t.Fatalf("text maxLength = %d; want 10000", limit)
	}
	if limit*6 > 64*1024-4096 {
		t.Fatalf("worst-case text of %d bytes leaves less than 4 KiB under the line limit", limit*6)
	}
	for _, name := range []string{"text-10000.json", "text-10000-lt.json", "text-10000-astral.json"} {
		file := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v5", "request", "valid", name)
		if err := ValidateHandoffRequest(readJSON(t, file)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestOnboardingCLIMapping(t *testing.T) {
	var mapping struct {
		Translate map[string]string `json:"translate"`
		ExitCodes map[string]int    `json:"exitCodes"`
		Cases     []struct {
			Name   string         `json:"name"`
			Op     string         `json:"op"`
			Reply  map[string]any `json:"reply"`
			Expect struct {
				OK   bool   `json:"ok"`
				Exit int    `json:"exit"`
				Code string `json:"code"`
			} `json:"expect"`
		} `json:"cases"`
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "cli-envelope", "onboarding", "mapping.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &mapping); err != nil {
		t.Fatal(err)
	}

	var schemaDoc struct {
		Defs struct {
			ErrorCode          struct{ Enum []string } `json:"errorCode"`
			OperationErrorCode struct{ Enum []string } `json:"operationErrorCode"`
		} `json:"$defs"`
	}
	schemaData, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v2.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(schemaData, &schemaDoc); err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{}
	for _, code := range schemaDoc.Defs.ErrorCode.Enum {
		if translated, ok := mapping.Translate[code]; ok {
			code = translated
		}
		want[code] = true
	}
	for _, code := range schemaDoc.Defs.OperationErrorCode.Enum {
		want[code] = true
	}
	for _, code := range []string{"internal_error", "usage_error", "conversation_refused", "app_not_running", "app_protocol_mismatch", "app_launch_failed", "cancelled"} {
		want[code] = true
	}
	var wantCodes, gotCodes []string
	for code := range want {
		wantCodes = append(wantCodes, code)
	}
	for code := range mapping.ExitCodes {
		gotCodes = append(gotCodes, code)
	}
	sort.Strings(wantCodes)
	sort.Strings(gotCodes)
	if !reflect.DeepEqual(gotCodes, wantCodes) {
		t.Fatalf("exitCodes keys = %v; want %v", gotCodes, wantCodes)
	}

	for _, c := range mapping.Cases {
		t.Run(c.Name, func(t *testing.T) {
			validateReply := ValidateOnboardingResponse
			if c.Reply["v"] != float64(2) {
				validateReply = ValidateSocketResponse
			}
			if err := validateReply(c.Reply); err != nil {
				t.Fatalf("reply: %v", err)
			}
			var envelope map[string]any
			if c.Expect.OK {
				if c.Expect.Exit != 0 {
					t.Fatalf("exit = %d for ok", c.Expect.Exit)
				}
				envelope = map[string]any{"v": float64(1), "ok": true, "result": c.Reply["result"]}
			} else {
				if exit, ok := mapping.ExitCodes[c.Expect.Code]; !ok || exit != c.Expect.Exit {
					t.Fatalf("exit = %d; exitCodes[%q] = %d (%v)", c.Expect.Exit, c.Expect.Code, exit, ok)
				}
				envelope = map[string]any{"v": float64(1), "ok": false, "error": map[string]any{"code": c.Expect.Code, "message": "m", "nextSteps": []any{}}}
			}
			if err := ValidateEnvelope(envelope); err != nil {
				t.Fatalf("envelope: %v", err)
			}
		})
	}
}

// The builder side of the open-link encoding rule (see the file's description): every expected URL must equal the rule applied to its inputs.
func TestOpenLinkCasesFollowEncodingRule(t *testing.T) {
	var cases struct {
		Build []struct {
			Name     string  `json:"name"`
			Root     string  `json:"root"`
			Path     string  `json:"path"`
			Frame    *string `json:"frame"`
			Expected string  `json:"expected"`
		} `json:"build"`
		Refuse []struct {
			Name string `json:"name"`
			URL  string `json:"url"`
		} `json:"refuse"`
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "open-link", "cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases.Build) == 0 || len(cases.Refuse) == 0 {
		t.Fatalf("want both kinds of case, got %d build and %d refuse", len(cases.Build), len(cases.Refuse))
	}
	encode := func(value string) string { return strings.ReplaceAll(url.QueryEscape(value), "+", "%20") }
	for _, entry := range cases.Build {
		got := "doan://open?root=" + encode(entry.Root) + "&canvas=" + encode(entry.Path)
		if entry.Frame != nil {
			got += "&frame=" + encode(*entry.Frame)
		}
		if got != entry.Expected {
			t.Errorf("%s: rule gives %q, file has %q", entry.Name, got, entry.Expected)
		}
	}
}

func TestRenderCheckChunkBudget(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v11", "response")
	full := readJSON(t, filepath.Join(dir, "valid", "read-chunk-full.json")).(map[string]any)
	schema := readJSON(t, filepath.Join("..", "..", "..", "schema", "app-socket.v11.schema.json")).(map[string]any)
	defs := schema["$defs"].(map[string]any)
	chunk := defs["chunkResponse"].(map[string]any)["properties"].(map[string]any)
	limit := int(chunk["data"].(map[string]any)["maxLength"].(float64))
	if limit != 61440 || len(full["data"].(string)) != limit {
		t.Fatal("fixture must carry a full 46,080-byte chunk")
	}
	line, err := json.Marshal(full)
	if err != nil || len(line)+1 > 64*1024 {
		t.Fatalf("chunk line including newline: %d bytes, error %v", len(line)+1, err)
	}
	old := readJSON(t, filepath.Join(dir, "invalid", "v1-bad-request.json"))
	if err := ValidateSocketResponse(old); err != nil {
		t.Fatalf("earlier app's refusal must remain valid v1: %v", err)
	}
}

func TestRenderCheckUTF16Fixtures(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v11", "request")
	for field, limit := range map[string]int{"selector": 1000, "text": 2000} {
		for _, c := range []struct {
			file  string
			units int
		}{{"valid/" + field + "-utf16-limit.json", limit}, {"invalid/utf16/" + field + "-utf16-over.json", limit + 1}} {
			request := readJSON(t, filepath.Join(dir, c.file))
			if err := ValidateRenderCheckRequest(request); err != nil {
				t.Fatalf("%s must reach the UTF-16 action check: %v", c.file, err)
			}
			action := request.(map[string]any)["action"].(map[string]any)
			if got := len(utf16.Encode([]rune(action[field].(string)))); got != c.units {
				t.Errorf("%s: got %d UTF-16 units, want %d", c.file, got, c.units)
			}
		}
	}
}
