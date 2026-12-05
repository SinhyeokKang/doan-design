import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import controlAuthSchema from "../../../schema/control-auth.v1.schema.json";
import appSocketSchema from "../../../schema/app-socket.v1.schema.json";
import appSocketV2Schema from "../../../schema/app-socket.v2.schema.json";
import appSocketV3Schema from "../../../schema/app-socket.v3.schema.json";
import appSocketV4Schema from "../../../schema/app-socket.v4.schema.json";
import appSocketV5Schema from "../../../schema/app-socket.v5.schema.json";
import appSocketV6Schema from "../../../schema/app-socket.v6.schema.json";
import appSocketV7Schema from "../../../schema/app-socket.v7.schema.json";
import appSocketV8Schema from "../../../schema/app-socket.v8.schema.json";
import appSocketV9Schema from "../../../schema/app-socket.v9.schema.json";
import appSocketV10Schema from "../../../schema/app-socket.v10.schema.json";
import appSocketV11Schema from "../../../schema/app-socket.v11.schema.json";
import appSocketV12Schema from "../../../schema/app-socket.v12.schema.json";
import appSocketV13Schema from "../../../schema/app-socket.v13.schema.json";
import configSchema from "../../../schema/config.v1.schema.json";
import configV2Schema from "../../../schema/config.v2.schema.json";
import configV3Schema from "../../../schema/config.v3.schema.json";
import envelopeSchema from "../../../schema/cli-envelope.v1.schema.json";
import runtimeSchema from "../../../schema/runtime.v1.schema.json";
import sessionsSchema from "../../../schema/sessions.v1.schema.json";
import type { DiscoveredRoot, HandoffRequest, HandoffResponse, OpenRequest, OpenResponse, PrototypeRequest, PrototypeResponse, RemoveRequest, RemoveResponse, RenderRequest, RenderResponse, RenderCheckRequest, RenderCheckResponse, RenderCheckV13Request, RenderCheckV13Response, SendRequest, SendResponse, SortV9Request, SortV9Response, SortV12Request, SortV12Response, WorkRequest, WorkResponse, OnboardingRequest, OnboardingResponse, RuntimeFile, Selection, SocketRequest, SocketResponse } from "./types";

const ajv = new Ajv2020();

// addSchema every file before the first getSchema: app-socket v3, v6 and v10 $ref v4 by its absolute $id.
for (const schema of [controlAuthSchema, configSchema, configV2Schema, configV3Schema, envelopeSchema, runtimeSchema, appSocketSchema, appSocketV2Schema, appSocketV3Schema, appSocketV4Schema, appSocketV5Schema, appSocketV6Schema, appSocketV7Schema, appSocketV8Schema, appSocketV9Schema, appSocketV10Schema, appSocketV11Schema, appSocketV12Schema, appSocketV13Schema, sessionsSchema]) {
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
export const validateHandoffRequest = load<HandoffRequest>(`${idOf(appSocketV5Schema)}#/$defs/request`);
export const validateHandoffResponse = load<HandoffResponse>(`${idOf(appSocketV5Schema)}#/$defs/response`);
export const validatePrototypeRequest = load<PrototypeRequest>(`${idOf(appSocketV6Schema)}#/$defs/request`);
export const validatePrototypeResponse = load<PrototypeResponse>(`${idOf(appSocketV6Schema)}#/$defs/response`);
export const validateRemoveRequest = load<RemoveRequest>(`${idOf(appSocketV7Schema)}#/$defs/request`);
export const validateRemoveResponse = load<RemoveResponse>(`${idOf(appSocketV7Schema)}#/$defs/response`);
export const validateSendRequest = load<SendRequest>(`${idOf(appSocketV8Schema)}#/$defs/request`);
export const validateSendResponse = load<SendResponse>(`${idOf(appSocketV8Schema)}#/$defs/response`);
export const validateSortRequest = load<SortV9Request>(`${idOf(appSocketV9Schema)}#/$defs/request`);
export const validateSortResponse = load<SortV9Response>(`${idOf(appSocketV9Schema)}#/$defs/response`);
export const validateSortV12Request = load<SortV12Request>(`${idOf(appSocketV12Schema)}#/$defs/request`);
export const validateSortV12Response = load<SortV12Response>(`${idOf(appSocketV12Schema)}#/$defs/response`);
export const validateRenderRequest = load<RenderRequest>(`${idOf(appSocketV10Schema)}#/$defs/request`);
export const validateRenderResponse = load<RenderResponse>(`${idOf(appSocketV10Schema)}#/$defs/response`);

export const validateSessionRecord = load(idOf(sessionsSchema));

export const validateRenderCheckRequest = load<RenderCheckRequest>(`${idOf(appSocketV11Schema)}#/$defs/request`);
export const validateRenderCheckResponse = load<RenderCheckResponse>(`${idOf(appSocketV11Schema)}#/$defs/response`);
export const validateRenderCheckV13Request = load<RenderCheckV13Request>(`${idOf(appSocketV13Schema)}#/$defs/request`);
export const validateRenderCheckV13Response = load<RenderCheckV13Response>(`${idOf(appSocketV13Schema)}#/$defs/response`);
