package cli

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// Only an earlier app's v1 bad_request, the shared fixture, lets the CLI ask a render again over v11.
func TestEarlierAppRefusal(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v13", "response", "invalid", "v1-bad-request.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture bytes.Buffer
	if err := json.Compact(&fixture, b); err != nil {
		t.Fatal(err)
	}
	if !earlierAppRefusal(fixture.Bytes()) {
		t.Fatal("the shared v1 bad_request is not an earlier app's refusal")
	}
	for _, line := range []string{
		``, `not json`, `[]`, `{}`,
		`{"v":1,"ok":false,"error":{"code":"bad_token","message":"The token does not match this app."}}`,
		`{"v":1,"ok":false,"error":{"code":"project_not_open","message":"m"}}`,
		`{"v":1,"ok":false,"error":{"code":"bad_request","message":"m"},"extra":1}`,
		// The app's connection-level fallback is a v1 bad_request too, but not the unknown-version refusal.
		`{"v":1,"ok":false,"error":{"code":"bad_request","message":"Doan could not handle this request."}}`,
		`{"v":1,"ok":true,"result":{}}`,
		`{"v":13,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v13 request."}}`,
	} {
		if earlierAppRefusal([]byte(line)) {
			t.Errorf("%q taken as an earlier app's refusal", line)
		}
	}
}
