package formats

import (
	"bytes"
	"fmt"
	"sync"

	"github.com/SinhyeokKang/doan-design/schema"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

const schemaBase = "https://doan.design/schema/"

// refusingLoader keeps schema resolution inside the embedded files: a $ref to any other URL is an error, never a network or disk read.
type refusingLoader struct{}

func (refusingLoader) Load(url string) (any, error) {
	return nil, fmt.Errorf("schema %s is not embedded", url)
}

var validators = sync.OnceValues(func() (map[string]*jsonschema.Schema, error) {
	compiler := jsonschema.NewCompiler()
	compiler.UseLoader(refusingLoader{})
	files := []string{"control-auth.v1", "config.v1", "config.v2", "config.v3", "cli-envelope.v1", "runtime.v1", "app-socket.v1", "app-socket.v2", "app-socket.v3", "app-socket.v4", "app-socket.v5", "app-socket.v6", "app-socket.v7", "app-socket.v8", "app-socket.v9", "app-socket.v10", "app-socket.v11", "app-socket.v12", "app-socket.v13", "sessions.v1"}
	// Register every file before compiling any: app-socket v3, v6 and v10 $ref v4 by its absolute $id.
	for _, name := range files {
		filename := name + ".schema.json"
		data, err := schema.Files.ReadFile(filename)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", filename, err)
		}
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", filename, err)
		}
		if err := compiler.AddResource(schemaBase+filename, document); err != nil {
			return nil, fmt.Errorf("load %s: %w", filename, err)
		}
	}
	targets := map[string]string{
		"control-request":     schemaBase + "control-auth.v1.schema.json#/$defs/request",
		"control-response":    schemaBase + "control-auth.v1.schema.json#/$defs/response",
		"config":              schemaBase + "config.v1.schema.json",
		"config-v2":           schemaBase + "config.v2.schema.json",
		"config-v3":           schemaBase + "config.v3.schema.json",
		"cli-envelope":        schemaBase + "cli-envelope.v1.schema.json",
		"runtime":             schemaBase + "runtime.v1.schema.json",
		"sessions":            schemaBase + "sessions.v1.schema.json",
		"socket-request":      schemaBase + "app-socket.v1.schema.json#/$defs/request",
		"socket-response":     schemaBase + "app-socket.v1.schema.json#/$defs/response",
		"selection":           schemaBase + "app-socket.v1.schema.json#/$defs/selection",
		"onboarding-request":  schemaBase + "app-socket.v2.schema.json#/$defs/request",
		"onboarding-response": schemaBase + "app-socket.v2.schema.json#/$defs/response",
		"work-request":        schemaBase + "app-socket.v3.schema.json#/$defs/request",
		"work-response":       schemaBase + "app-socket.v3.schema.json#/$defs/response",
		"open-request":        schemaBase + "app-socket.v4.schema.json#/$defs/request",
		"open-response":       schemaBase + "app-socket.v4.schema.json#/$defs/response",
		"handoff-request":     schemaBase + "app-socket.v5.schema.json#/$defs/request",
		"handoff-response":    schemaBase + "app-socket.v5.schema.json#/$defs/response",
		"prototype-request":   schemaBase + "app-socket.v6.schema.json#/$defs/request",
		"prototype-response":  schemaBase + "app-socket.v6.schema.json#/$defs/response",
		"remove-request":      schemaBase + "app-socket.v7.schema.json#/$defs/request",
		"remove-response":     schemaBase + "app-socket.v7.schema.json#/$defs/response",
		"send-request":        schemaBase + "app-socket.v8.schema.json#/$defs/request",
		"send-response":       schemaBase + "app-socket.v8.schema.json#/$defs/response",
		"sort-request":        schemaBase + "app-socket.v9.schema.json#/$defs/request",
		"sort-response":       schemaBase + "app-socket.v9.schema.json#/$defs/response",
		"render-request":      schemaBase + "app-socket.v10.schema.json#/$defs/request",
		"render-response":     schemaBase + "app-socket.v10.schema.json#/$defs/response",

		"render-check-request":      schemaBase + "app-socket.v11.schema.json#/$defs/request",
		"render-check-response":     schemaBase + "app-socket.v11.schema.json#/$defs/response",
		"sort-v12-request":          schemaBase + "app-socket.v12.schema.json#/$defs/request",
		"sort-v12-response":         schemaBase + "app-socket.v12.schema.json#/$defs/response",
		"render-check-v13-request":  schemaBase + "app-socket.v13.schema.json#/$defs/request",
		"render-check-v13-response": schemaBase + "app-socket.v13.schema.json#/$defs/response",
	}
	compiled := make(map[string]*jsonschema.Schema, len(targets))
	for name, url := range targets {
		validator, err := compiler.Compile(url)
		if err != nil {
			return nil, fmt.Errorf("compile %s: %w", url, err)
		}
		compiled[name] = validator
	}
	return compiled, nil
})

func validate(name string, value any) error {
	compiled, err := validators()
	if err != nil {
		return err
	}
	return compiled[name].Validate(value)
}

// ValidateControlRequest checks the private transport authentication preamble.
func ValidateControlRequest(value any) error { return validate("control-request", value) }

// ValidateControlResponse checks acceptance before the proxy forwards MCP bytes.
func ValidateControlResponse(value any) error { return validate("control-response", value) }

func ValidateConfig(value any) error {
	if obj, ok := value.(map[string]any); ok {
		switch obj["v"] {
		case float64(2):
			return validate("config-v2", value)
		case float64(3):
			return validate("config-v3", value)
		}
	}
	return validate("config", value)
}
func ValidateEnvelope(value any) error       { return validate("cli-envelope", value) }
func ValidateRuntimeFile(value any) error    { return validate("runtime", value) }
func ValidateSocketRequest(value any) error  { return validate("socket-request", value) }
func ValidateSocketResponse(value any) error { return validate("socket-response", value) }
func ValidateSelection(value any) error      { return validate("selection", value) }

func ValidateOnboardingRequest(value any) error  { return validate("onboarding-request", value) }
func ValidateOnboardingResponse(value any) error { return validate("onboarding-response", value) }

func ValidateWorkRequest(value any) error  { return validate("work-request", value) }
func ValidateWorkResponse(value any) error { return validate("work-response", value) }

func ValidateOpenRequest(value any) error  { return validate("open-request", value) }
func ValidateOpenResponse(value any) error { return validate("open-response", value) }

func ValidateHandoffRequest(value any) error  { return validate("handoff-request", value) }
func ValidateHandoffResponse(value any) error { return validate("handoff-response", value) }

func ValidatePrototypeRequest(value any) error  { return validate("prototype-request", value) }
func ValidatePrototypeResponse(value any) error { return validate("prototype-response", value) }

func ValidateRemoveRequest(value any) error  { return validate("remove-request", value) }
func ValidateRemoveResponse(value any) error { return validate("remove-response", value) }

func ValidateSendRequest(value any) error  { return validate("send-request", value) }
func ValidateSendResponse(value any) error { return validate("send-response", value) }

func ValidateSortRequest(value any) error  { return validate("sort-request", value) }
func ValidateSortResponse(value any) error { return validate("sort-response", value) }

func ValidateRenderRequest(value any) error  { return validate("render-request", value) }
func ValidateRenderResponse(value any) error { return validate("render-response", value) }

func ValidateSessionRecord(value any) error { return validate("sessions", value) }

func ValidateRenderCheckRequest(value any) error  { return validate("render-check-request", value) }
func ValidateRenderCheckResponse(value any) error { return validate("render-check-response", value) }

func ValidateSortV12Request(value any) error  { return validate("sort-v12-request", value) }
func ValidateSortV12Response(value any) error { return validate("sort-v12-response", value) }

func ValidateRenderCheckV13Request(value any) error {
	return validate("render-check-v13-request", value)
}
func ValidateRenderCheckV13Response(value any) error {
	return validate("render-check-v13-response", value)
}
