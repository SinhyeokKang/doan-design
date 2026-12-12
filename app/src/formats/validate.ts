import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import controlAuthSchema from "../../../schema/control-auth.v1.schema.json";
import appSocketSchema from "../../../schema/app-socket.v1.schema.json";
import appSocketV2Schema from "../../../schema/app-socket.v2.schema.json";
import appSocketV3Schema from "../../../schema/app-socket.v3.schema.json";
import appSocketV4Schema from "../../../schema/app-socket.v4.schema.json";
import appSocketV6Schema from "../../../schema/app-socket.v6.schema.json";
import appSocketV7Schema from "../../../schema/app-socket.v7.schema.json";
import appSocketV10Schema from "../../../schema/app-socket.v10.schema.json";
import appSocketV11Schema from "../../../schema/app-socket.v11.schema.json";
import appSocketV13Schema from "../../../schema/app-socket.v13.schema.json";
import appSocketV14Schema from "../../../schema/app-socket.v14.schema.json";
import appSocketV15Schema from "../../../schema/app-socket.v15.schema.json";
import appSocketV16Schema from "../../../schema/app-socket.v16.schema.json";
import configSchema from "../../../schema/config.v1.schema.json";
import configV2Schema from "../../../schema/config.v2.schema.json";
import configV3Schema from "../../../schema/config.v3.schema.json";
import envelopeSchema from "../../../schema/cli-envelope.v1.schema.json";
import runtimeSchema from "../../../schema/runtime.v1.schema.json";
import type { ActiveDoc, ActiveV15Request, ActiveV15Response, OpenDocRequest, OpenDocResponse, ActiveV14Request, ActiveV14Response, DiscoveredRoot, OpenRequest, OpenResponse, PrototypeRequest, PrototypeResponse, RemoveRequest, RemoveResponse, RenderRequest, RenderResponse, RenderCheckRequest, RenderCheckResponse, RenderCheckV13Request, RenderCheckV13Response, WorkRequest, WorkResponse, OnboardingRequest, OnboardingResponse, RuntimeFile, Selection, SocketRequest, SocketResponse } from "./types";

const ajv = new Ajv2020();

// addSchema every file before the first getSchema: app-socket v3, v6 and v10 $ref v4 by its absolute $id.
for (const schema of [controlAuthSchema, configSchema, configV2Schema, configV3Schema, envelopeSchema, runtimeSchema, appSocketSchema, appSocketV2Schema, appSocketV3Schema, appSocketV4Schema, appSocketV6Schema, appSocketV7Schema, appSocketV10Schema, appSocketV11Schema, appSocketV13Schema, appSocketV14Schema, appSocketV15Schema, appSocketV16Schema]) {
  ajv.addSchema(schema);
}

function load<T>(ref: string): ValidateFunction<T> {
  const validate = ajv.getSchema<T>(ref);
  if (!validate) throw new Error(`schema not found: ${ref}`);
  return validate;
}

const idOf = (schema: { $id: string }) => schema.$id;

const validateConfigV1 = load(idOf(configSchema));
const validateConfigV2 = load(idOf(configV2Schema));
const validateConfigV3 = load<{ sources: { name: string; remote: string }[] }>(idOf(configV3Schema));
// JSON Schema uniqueItems compares whole items, so a repeated name or remote is refused here, as Go's ParseConfig does.
const distinctSources = (sources: { name: string; remote: string }[]): boolean =>
  new Set(sources.map((source) => source.name)).size === sources.length && new Set(sources.map((source) => source.remote)).size === sources.length;
// Validates the private Go-to-main authentication preamble against its shared contract.
export const validateControlRequest = load<{ key: string }>(`${idOf(controlAuthSchema)}#/$defs/request`);
// Validates authentication acceptance before any MCP stream is forwarded.
export const validateControlResponse = load<{ ok: true }>(`${idOf(controlAuthSchema)}#/$defs/response`);
export const validateConfig = (value: unknown): boolean => {
  if (validateConfigV3(value)) return distinctSources(value.sources);
  return validateConfigV1(value) || validateConfigV2(value);
};
export const validateBelowRoots = load<DiscoveredRoot[]>(`${idOf(envelopeSchema)}#/$defs/below`);
export const validateEnvelope = load(idOf(envelopeSchema));
export const validateRuntimeFile = load<RuntimeFile>(idOf(runtimeSchema));
export const validateSocketRequest = load<SocketRequest>(`${idOf(appSocketSchema)}#/$defs/request`);
export const validateSocketResponse = load<SocketResponse>(`${idOf(appSocketSchema)}#/$defs/response`);
export const validateSelection = load<Selection>(`${idOf(appSocketSchema)}#/$defs/selection`);
export const validateOnboardingRequest = load<OnboardingRequest>(`${idOf(appSocketV2Schema)}#/$defs/request`);
export const validateOnboardingResponse = load<OnboardingResponse>(`${idOf(appSocketV2Schema)}#/$defs/response`);
export const validateWorkRequest = load<WorkRequest>(`${idOf(appSocketV3Schema)}#/$defs/request`);
export const validateWorkResponse = load<WorkResponse>(`${idOf(appSocketV3Schema)}#/$defs/response`);
export const validateOpenRequest = load<OpenRequest>(`${idOf(appSocketV4Schema)}#/$defs/request`);
export const validateOpenResponse = load<OpenResponse>(`${idOf(appSocketV4Schema)}#/$defs/response`);
export const validatePrototypeRequest = load<PrototypeRequest>(`${idOf(appSocketV6Schema)}#/$defs/request`);
export const validatePrototypeResponse = load<PrototypeResponse>(`${idOf(appSocketV6Schema)}#/$defs/response`);
export const validateRemoveRequest = load<RemoveRequest>(`${idOf(appSocketV7Schema)}#/$defs/request`);
export const validateRemoveResponse = load<RemoveResponse>(`${idOf(appSocketV7Schema)}#/$defs/response`);
export const validateRenderRequest = load<RenderRequest>(`${idOf(appSocketV10Schema)}#/$defs/request`);
export const validateRenderResponse = load<RenderResponse>(`${idOf(appSocketV10Schema)}#/$defs/response`);

export const validateRenderCheckRequest = load<RenderCheckRequest>(`${idOf(appSocketV11Schema)}#/$defs/request`);
export const validateRenderCheckResponse = load<RenderCheckResponse>(`${idOf(appSocketV11Schema)}#/$defs/response`);
export const validateRenderCheckV13Request = load<RenderCheckV13Request>(`${idOf(appSocketV13Schema)}#/$defs/request`);
export const validateRenderCheckV13Response = load<RenderCheckV13Response>(`${idOf(appSocketV13Schema)}#/$defs/response`);
export const validateActiveV14Request = load<ActiveV14Request>(`${idOf(appSocketV14Schema)}#/$defs/request`);
export const validateActiveV14Response = load<ActiveV14Response>(`${idOf(appSocketV14Schema)}#/$defs/response`);
export const validateActiveV15Request = load<ActiveV15Request>(`${idOf(appSocketV15Schema)}#/$defs/request`);
export const validateActiveV15Response = load<ActiveV15Response>(`${idOf(appSocketV15Schema)}#/$defs/response`);
// The shown document as v15 sends it: a listed path that fits docPath, with its listed title; anything else is sent as null.
export const validateActiveDoc = load<ActiveDoc>(`${idOf(appSocketV15Schema)}#/$defs/doc`);
export const validateOpenDocRequest = load<OpenDocRequest>(`${idOf(appSocketV16Schema)}#/$defs/request`);
export const validateOpenDocResponse = load<OpenDocResponse>(`${idOf(appSocketV16Schema)}#/$defs/response`);
