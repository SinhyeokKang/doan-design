import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import appSocketV2Schema from "../../../schema/app-socket.v2.schema.json";
import appSocketV5Schema from "../../../schema/app-socket.v5.schema.json";
import appSocketV8Schema from "../../../schema/app-socket.v8.schema.json";
import appSocketV10Schema from "../../../schema/app-socket.v10.schema.json";
import {
  validateControlRequest,
  validateControlResponse,
  validateConfig,
  validateEnvelope,
  validateHandoffRequest,
  validateHandoffResponse,
  validateOnboardingRequest,
  validateOnboardingResponse,
  validateOpenRequest,
  validateOpenResponse,
  validatePrototypeRequest,
  validatePrototypeResponse,
  validateRemoveRequest,
  validateRemoveResponse,
  validateRenderCheckRequest,
  validateRenderCheckResponse,
  validateRenderRequest,
  validateRenderResponse,
  validateRuntimeFile,
  validateSendRequest,
  validateSendResponse,
  validateSessionRecord,
  validateSelection,
  validateSocketRequest,
  validateSocketResponse,
  validateSortRequest,
  validateSortResponse,
  validateSortV12Request,
  validateSortV12Response,
  validateRenderCheckV13Request,
  validateRenderCheckV13Response,
  validateWorkRequest,
  validateWorkResponse,
} from "./validate";

type Validate = (value: unknown) => boolean;

const fixtureDirectory = (name: string, validity: string) => new URL(`../../../schema/fixtures/${name}/${validity}/`, import.meta.url);
const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, "utf8"));

const fixtureFiles = (name: string, validity: string) =>
  readdirSync(fixtureDirectory(name, validity)).filter((file) => file.endsWith(".json")).sort();

const groups: { name: string; validate: Validate }[] = [
  { name: "control-auth-v1/request", validate: validateControlRequest },
  { name: "control-auth-v1/response", validate: validateControlResponse },
  { name: "config", validate: validateConfig },
  { name: "config-v2", validate: validateConfig },
  { name: "config-v3", validate: validateConfig },
  { name: "cli-envelope", validate: validateEnvelope },
  { name: "runtime", validate: validateRuntimeFile },
  { name: "sessions", validate: validateSessionRecord },
  { name: "app-socket/request", validate: validateSocketRequest },
  { name: "app-socket/response", validate: validateSocketResponse },
  { name: "app-socket/selection", validate: validateSelection },
  { name: "app-socket-v2/request", validate: validateOnboardingRequest },
  { name: "app-socket-v2/response", validate: validateOnboardingResponse },
  { name: "app-socket-v3/request", validate: validateWorkRequest },
  { name: "app-socket-v3/response", validate: validateWorkResponse },
  { name: "app-socket-v4/request", validate: validateOpenRequest },
  { name: "app-socket-v4/response", validate: validateOpenResponse },
  { name: "app-socket-v5/request", validate: validateHandoffRequest },
  { name: "app-socket-v5/response", validate: validateHandoffResponse },
  { name: "app-socket-v6/request", validate: validatePrototypeRequest },
  { name: "app-socket-v6/response", validate: validatePrototypeResponse },
  { name: "app-socket-v7/request", validate: validateRemoveRequest },
  { name: "app-socket-v7/response", validate: validateRemoveResponse },
  { name: "app-socket-v8/request", validate: validateSendRequest },
  { name: "app-socket-v8/response", validate: validateSendResponse },
  { name: "app-socket-v9/request", validate: validateSortRequest },
  { name: "app-socket-v9/response", validate: validateSortResponse },
  { name: "app-socket-v11/request", validate: validateRenderCheckRequest },
  { name: "app-socket-v11/response", validate: validateRenderCheckResponse },
  { name: "app-socket-v10/request", validate: validateRenderRequest },
  { name: "app-socket-v10/response", validate: validateRenderResponse },
  { name: "app-socket-v12/request", validate: validateSortV12Request },
  { name: "app-socket-v12/response", validate: validateSortV12Response },
  { name: "app-socket-v13/request", validate: validateRenderCheckV13Request },
  { name: "app-socket-v13/response", validate: validateRenderCheckV13Response },
];

for (const { name, validate } of groups) {
  describe(name, () => {
    for (const validity of ["valid", "invalid"]) {
      const files = fixtureFiles(name, validity);
      test(`${validity} fixtures exist`, () => expect(files.length).toBeGreaterThan(0));
      for (const file of files) {
        test(`${validity}/${file}`, () => {
          expect(validate(readJson(new URL(file, fixtureDirectory(name, validity))))).toBe(validity === "valid");
        });
      }
    }
  });
}

describe("config v3 source identities", () => {
  const source = (name: string, remote: string) => ({ name, remote });
  test("accepts distinct names and remotes", () => {
    expect(validateConfig({ v: 3, sources: [source("web", "github.com/acme/web"), source("mobile", "github.com/acme/mobile")] })).toBe(true);
  });
  test("rejects a repeated name", () => {
    expect(validateConfig({ v: 3, sources: [source("web", "github.com/acme/web"), source("web", "github.com/acme/mobile")] })).toBe(false);
  });
  test("rejects a repeated remote", () => {
    expect(validateConfig({ v: 3, sources: [source("web", "github.com/acme/web"), source("site", "github.com/acme/web")] })).toBe(false);
  });
});

describe("app-socket v3 stays apart from v1 and v2", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v3 = kind === "request" ? validateWorkRequest : validateWorkResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v3`, () => expect(v3(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v3/${kind}`, "valid")) {
      test(`v3 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v3/${kind}`, "valid"))))).toBe(false));
    }
  }
});

describe("app-socket v4 stays apart from v1, v2 and v3", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v4 = kind === "request" ? validateOpenRequest : validateOpenResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v4`, () => expect(v4(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v4/${kind}`, "valid")) {
      test(`v4 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v4/${kind}`, "valid"))))).toBe(false));
    }
  }
});

describe("app-socket v5 stays apart from v1 to v4", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v5 = kind === "request" ? validateHandoffRequest : validateHandoffResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v5`, () => expect(v5(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v5/${kind}`, "valid")) {
      test(`v5 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v5/${kind}`, "valid"))))).toBe(false));
    }
  }
});

describe("app-socket v6 stays apart from v1 to v5", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v6 = kind === "request" ? validatePrototypeRequest : validatePrototypeResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v6`, () => expect(v6(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v6/${kind}`, "valid")) {
      test(`v6 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v6/${kind}`, "valid"))))).toBe(false));
    }
  }
});

describe("app-socket v7 stays apart from v1 to v6", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v7 = kind === "request" ? validateRemoveRequest : validateRemoveResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v7`, () => expect(v7(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v7/${kind}`, "valid")) {
      test(`v7 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v7/${kind}`, "valid"))))).toBe(false));
    }
  }
});

describe("app-socket v8 stays apart from v1 to v7", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "request", label: "v7", dir: "app-socket-v7/request", validate: validateRemoveRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
    { kind: "response", label: "v7", dir: "app-socket-v7/response", validate: validateRemoveResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v8 = kind === "request" ? validateSendRequest : validateSendResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v8`, () => expect(v8(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v8/${kind}`, "valid")) {
      test(`v8 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v8/${kind}`, "valid"))))).toBe(false));
    }
  }
});

// An earlier app answers a v8 request on its v1 path, so the reply is a v1 bad_request that no v8 reader accepts.
describe("app-socket v8 earlier-app reply", () => {
  test("is a v1 bad_request that is not a v8 response", () => {
    const reply = readJson(new URL("v1-bad-request.json", fixtureDirectory("app-socket-v8/response", "invalid")));
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    expect(validateSendResponse(reply)).toBe(false);
  });
});

describe("app-socket v9 stays apart from v1 to v8", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "request", label: "v7", dir: "app-socket-v7/request", validate: validateRemoveRequest },
    { kind: "request", label: "v8", dir: "app-socket-v8/request", validate: validateSendRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
    { kind: "response", label: "v7", dir: "app-socket-v7/response", validate: validateRemoveResponse },
    { kind: "response", label: "v8", dir: "app-socket-v8/response", validate: validateSendResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v9 = kind === "request" ? validateSortRequest : validateSortResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v9`, () => expect(v9(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v9/${kind}`, "valid")) {
      test(`v9 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v9/${kind}`, "valid"))))).toBe(false));
    }
  }
});

// An earlier app answers a v9 request on its v1 path, so the reply is a v1 bad_request that no v9 reader accepts.
describe("app-socket v9 earlier-app reply", () => {
  test("is a v1 bad_request that is not a v9 response", () => {
    const reply = readJson(new URL("v1-bad-request.json", fixtureDirectory("app-socket-v9/response", "invalid")));
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    expect(validateSocketResponse(reply)).toBe(true);
    expect(validateSortResponse(reply)).toBe(false);
  });
});

// v12 carries the order v9 cannot, so a v12 reply to a v9 read reaches an earlier CLI as another protocol.
describe("app-socket v12 stays apart from v1 to v11", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "request", label: "v7", dir: "app-socket-v7/request", validate: validateRemoveRequest },
    { kind: "request", label: "v8", dir: "app-socket-v8/request", validate: validateSendRequest },
    { kind: "request", label: "v9", dir: "app-socket-v9/request", validate: validateSortRequest },
    { kind: "request", label: "v10", dir: "app-socket-v10/request", validate: validateRenderRequest },
    { kind: "request", label: "v11", dir: "app-socket-v11/request", validate: validateRenderCheckRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
    { kind: "response", label: "v7", dir: "app-socket-v7/response", validate: validateRemoveResponse },
    { kind: "response", label: "v8", dir: "app-socket-v8/response", validate: validateSendResponse },
    { kind: "response", label: "v9", dir: "app-socket-v9/response", validate: validateSortResponse },
    { kind: "response", label: "v10", dir: "app-socket-v10/response", validate: validateRenderResponse },
    { kind: "response", label: "v11", dir: "app-socket-v11/response", validate: validateRenderCheckResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v12 = kind === "request" ? validateSortV12Request : validateSortV12Response;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v12`, () => expect(v12(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v12/${kind}`, "valid")) {
      test(`v12 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v12/${kind}`, "valid"))))).toBe(false));
    }
  }
  test("an earlier app's v1 bad_request is not a v12 response", () => {
    const reply = readJson(new URL("v1-bad-request.json", fixtureDirectory("app-socket-v12/response", "invalid")));
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    expect(validateSocketResponse(reply)).toBe(true);
    expect(validateSortV12Response(reply)).toBe(false);
  });
});

// v13 names the scale v11 cannot carry, so an earlier CLI never takes a v13 reply.
describe("app-socket v13 stays apart from v1 to v12", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "request", label: "v7", dir: "app-socket-v7/request", validate: validateRemoveRequest },
    { kind: "request", label: "v8", dir: "app-socket-v8/request", validate: validateSendRequest },
    { kind: "request", label: "v9", dir: "app-socket-v9/request", validate: validateSortRequest },
    { kind: "request", label: "v10", dir: "app-socket-v10/request", validate: validateRenderRequest },
    { kind: "request", label: "v11", dir: "app-socket-v11/request", validate: validateRenderCheckRequest },
    { kind: "request", label: "v12", dir: "app-socket-v12/request", validate: validateSortV12Request },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
    { kind: "response", label: "v7", dir: "app-socket-v7/response", validate: validateRemoveResponse },
    { kind: "response", label: "v8", dir: "app-socket-v8/response", validate: validateSendResponse },
    { kind: "response", label: "v9", dir: "app-socket-v9/response", validate: validateSortResponse },
    { kind: "response", label: "v10", dir: "app-socket-v10/response", validate: validateRenderResponse },
    { kind: "response", label: "v11", dir: "app-socket-v11/response", validate: validateRenderCheckResponse },
    { kind: "response", label: "v12", dir: "app-socket-v12/response", validate: validateSortV12Response },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v13 = kind === "request" ? validateRenderCheckV13Request : validateRenderCheckV13Response;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v13`, () => expect(v13(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v13/${kind}`, "valid")) {
      test(`v13 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v13/${kind}`, "valid"))))).toBe(false));
    }
  }
  test("an earlier app's v1 bad_request is not a v13 response", () => {
    const reply = readJson(new URL("v1-bad-request.json", fixtureDirectory("app-socket-v13/response", "invalid")));
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    expect(validateSocketResponse(reply)).toBe(true);
    expect(validateRenderCheckV13Response(reply)).toBe(false);
  });
});

describe("app-socket v10 stays apart from v1 to v9", () => {
  const others: { kind: string; label: string; dir: string; validate: Validate }[] = [
    { kind: "request", label: "v1", dir: "app-socket/request", validate: validateSocketRequest },
    { kind: "request", label: "v2", dir: "app-socket-v2/request", validate: validateOnboardingRequest },
    { kind: "request", label: "v3", dir: "app-socket-v3/request", validate: validateWorkRequest },
    { kind: "request", label: "v4", dir: "app-socket-v4/request", validate: validateOpenRequest },
    { kind: "request", label: "v5", dir: "app-socket-v5/request", validate: validateHandoffRequest },
    { kind: "request", label: "v6", dir: "app-socket-v6/request", validate: validatePrototypeRequest },
    { kind: "request", label: "v7", dir: "app-socket-v7/request", validate: validateRemoveRequest },
    { kind: "request", label: "v8", dir: "app-socket-v8/request", validate: validateSendRequest },
    { kind: "request", label: "v9", dir: "app-socket-v9/request", validate: validateSortRequest },
    { kind: "response", label: "v1", dir: "app-socket/response", validate: validateSocketResponse },
    { kind: "response", label: "v2", dir: "app-socket-v2/response", validate: validateOnboardingResponse },
    { kind: "response", label: "v3", dir: "app-socket-v3/response", validate: validateWorkResponse },
    { kind: "response", label: "v4", dir: "app-socket-v4/response", validate: validateOpenResponse },
    { kind: "response", label: "v5", dir: "app-socket-v5/response", validate: validateHandoffResponse },
    { kind: "response", label: "v6", dir: "app-socket-v6/response", validate: validatePrototypeResponse },
    { kind: "response", label: "v7", dir: "app-socket-v7/response", validate: validateRemoveResponse },
    { kind: "response", label: "v8", dir: "app-socket-v8/response", validate: validateSendResponse },
    { kind: "response", label: "v9", dir: "app-socket-v9/response", validate: validateSortResponse },
  ];
  for (const { kind, label, dir, validate } of others) {
    const v10 = kind === "request" ? validateRenderRequest : validateRenderResponse;
    for (const file of fixtureFiles(dir, "valid")) {
      test(`${label} ${kind} ${file} is not v10`, () => expect(v10(readJson(new URL(file, fixtureDirectory(dir, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v10/${kind}`, "valid")) {
      test(`v10 ${kind} ${file} is not ${label}`, () => expect(validate(readJson(new URL(file, fixtureDirectory(`app-socket-v10/${kind}`, "valid"))))).toBe(false));
    }
  }
});

// An earlier app answers a v10 request on its v1 path, so the reply is a v1 bad_request that no v10 reader accepts.
describe("app-socket v10 earlier-app reply", () => {
  test("is a v1 bad_request that is not a v10 response", () => {
    const reply = readJson(new URL("v1-bad-request.json", fixtureDirectory("app-socket-v10/response", "invalid")));
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    expect(validateSocketResponse(reply)).toBe(true);
    expect(validateRenderResponse(reply)).toBe(false);
  });
});

// The render chunk limit lives in the schema's data maxLength: base64 of 46,080 raw bytes, so a reply line with the
// largest chunk and offset stays under the 64 KiB socket line limit.
describe("app-socket v10 chunk limit", () => {
  const limit = appSocketV10Schema.$defs.chunkResponse.properties.data.maxLength;
  test("is the base64 of 46,080 bytes", () => {
    expect(limit).toBe(61440);
    expect((limit / 4) * 3).toBe(46080);
  });
  test("the largest chunk reply fits one line", () => {
    const line = JSON.stringify({ v: 10, ok: true, offset: Number.MAX_SAFE_INTEGER, data: "A".repeat(limit) });
    expect(Buffer.byteLength(`${line}\n`)).toBeLessThanOrEqual(64 * 1024);
  });
  test("the boundary fixtures sit on the limit", () => {
    const data = (validity: string, file: string) => (readJson(new URL(file, fixtureDirectory("app-socket-v10/response", validity))) as { data: string }).data;
    expect(data("valid", "read-chunk-full.json").length).toBe(limit);
    expect(data("invalid", "chunk-over-limit.json").length).toBe(limit + 4);
  });
});

// v8 repeats v5's refusal codes by value, since the schemas share nothing.
describe("app-socket v8 refusal codes", () => {
  test("equal v5's", () => {
    const codes = (schema: { $defs: { errorCode: { enum: string[] } } }) => schema.$defs.errorCode.enum;
    expect(codes(appSocketV8Schema)).toEqual(codes(appSocketV5Schema));
  });
});

// The schema counts a frame id in code points, while the app and the injected prototype script count UTF-16 units,
// so the boundary fixtures must sit on each side of both counts for the CLI's own UTF-16 check to be meaningful.
describe("app-socket v6 frame boundary fixtures", () => {
  const cases: { validity: string; file: string; codePoints: number; utf16Units: number }[] = [
    { validity: "valid", file: "frame-200.json", codePoints: 200, utf16Units: 200 },
    { validity: "valid", file: "frame-200-astral.json", codePoints: 200, utf16Units: 400 },
    { validity: "invalid", file: "frame-201.json", codePoints: 201, utf16Units: 201 },
    { validity: "invalid", file: "frame-201-astral.json", codePoints: 201, utf16Units: 402 },
  ];
  for (const { validity, file, codePoints, utf16Units } of cases) {
    test(file, () => {
      const { frame } = readJson(new URL(file, fixtureDirectory("app-socket-v6/request", validity))) as { frame: string };
      expect([[...frame].length, frame.length]).toEqual([codePoints, utf16Units]);
    });
  }
});

// The v6 mark pattern must be the convention 14 grammar that the Go parser, the app and the injected script carry.
describe("app-socket v6 mark follows the shared prototype-mark cases", () => {
  const { values } = readJson(new URL("../../../schema/fixtures/prototype-mark/cases.json", import.meta.url)) as {
    values: { name: string; value: string; valid: boolean }[];
  };
  const base = readJson(new URL("play.json", fixtureDirectory("app-socket-v6/request", "valid"))) as Record<string, unknown>;
  test("cases exist", () => expect(values.length).toBeGreaterThan(0));
  for (const { name, value, valid } of values) {
    test(name, () => expect(validatePrototypeRequest({ ...base, mark: value })).toBe(valid));
  }
});

// HANDOFF_TEXT_LIMIT lives in the schema's maxLength; the CLI and the app read it from there. A code point serializes to at most 6 bytes in JSON (U+2028 as \u2028, '<' escaped by Go's json.Marshal).
describe("app-socket v5 text limit", () => {
  const limit = appSocketV5Schema.$defs.request.properties.text.maxLength;
  test("worst-case serialization leaves headroom under the 64 KiB line limit", () => {
    expect(limit).toBe(10000);
    expect(limit * 6).toBeLessThanOrEqual(64 * 1024 - 4096);
  });
  test("the boundary fixtures sit on the limit", () => {
    const boundary = (file: string) => (readJson(new URL(file, fixtureDirectory("app-socket-v5/request", file.includes("10001") ? "invalid" : "valid"))) as { text: string }).text;
    expect([...boundary("text-10000.json")].length).toBe(limit);
    expect([...boundary("text-10001.json")].length).toBe(limit + 1);
  });
});

// A reply to a request without storage must stay readable by older clients, whose schema rejects unknown
// properties: no storage key and no .git/info/exclude label.
describe("app-socket v2 storage-less inspection replies stay readable by older clients", () => {
  const files = fixtureFiles("app-socket-v2/response", "valid").filter((file) => file.endsWith("-storageless.json"));
  const olderChanges = [".doan/config.json", ".doan/canvases/", ".gitattributes"];
  type Item = Record<string, unknown> & { changes: string[] };
  test("fixtures exist", () => expect(files.length).toBeGreaterThanOrEqual(2));
  for (const file of files) {
    test(file, () => {
      const reply = readJson(new URL(file, fixtureDirectory("app-socket-v2/response", "valid"))) as {
        result: { operation: { inspection: { candidates: (Item & { path: string })[]; clone?: Item & { destination: string } } } };
      };
      const { candidates, clone } = reply.result.operation.inspection;
      const items: [Item, string][] = [...candidates.map((c): [Item, string] => [c, "path"]), ...(clone ? [[clone, "destination"] as [Item, string]] : [])];
      for (const [item, pathKey] of items) {
        expect(Object.keys(item).filter((key) => key !== pathKey && key !== "changes")).toEqual([]);
        expect(item.changes.filter((change) => !olderChanges.includes(change))).toEqual([]);
      }
    });
  }
});

describe("app-socket v1 and v2 stay apart", () => {
  const pairs: { kind: string; v1: Validate; v2: Validate }[] = [
    { kind: "request", v1: validateSocketRequest, v2: validateOnboardingRequest },
    { kind: "response", v1: validateSocketResponse, v2: validateOnboardingResponse },
  ];
  for (const { kind, v1, v2 } of pairs) {
    for (const file of fixtureFiles(`app-socket/${kind}`, "valid")) {
      test(`v1 ${kind} ${file} is not v2`, () => expect(v2(readJson(new URL(file, fixtureDirectory(`app-socket/${kind}`, "valid"))))).toBe(false));
    }
    for (const file of fixtureFiles(`app-socket-v2/${kind}`, "valid")) {
      test(`v2 ${kind} ${file} is not v1`, () => expect(v1(readJson(new URL(file, fixtureDirectory(`app-socket-v2/${kind}`, "valid"))))).toBe(false));
    }
  }
});

interface MappingCase {
  name: string;
  op: string;
  reply: { v: number };
  expect: { ok: boolean; exit: number; code?: string };
}
interface Mapping {
  translate: Record<string, string>;
  exitCodes: Record<string, number>;
  cases: MappingCase[];
}

describe("onboarding CLI mapping", () => {
  const mapping = readJson(new URL("../../../schema/fixtures/cli-envelope/onboarding/mapping.json", import.meta.url)) as Mapping;

  test("every code a command can return has an exit code", () => {
    const socketCodes = appSocketV2Schema.$defs.errorCode.enum.map((code) => mapping.translate[code] ?? code);
    const operationCodes = appSocketV2Schema.$defs.operationErrorCode.enum;
    const cliCodes = ["internal_error", "usage_error", "conversation_refused", "app_not_running", "app_protocol_mismatch", "app_launch_failed", "cancelled"];
    expect(Object.keys(mapping.exitCodes).sort()).toEqual([...new Set([...socketCodes, ...operationCodes, ...cliCodes])].sort());
  });

  for (const { name, reply, expect: expected } of mapping.cases) {
    test(name, () => {
      expect(reply.v === 2 ? validateOnboardingResponse(reply) : validateSocketResponse(reply)).toBe(true);
      if (expected.ok) {
        expect(expected.exit).toBe(0);
        expect(validateEnvelope({ v: 1, ok: true, result: (reply as { result?: unknown }).result })).toBe(true);
      } else {
        expect(expected.code && mapping.exitCodes[expected.code]).toBe(expected.exit);
        expect(validateEnvelope({ v: 1, ok: false, error: { code: expected.code, message: "m", nextSteps: [] } })).toBe(true);
      }
    });
  }
});

describe("open-link cases", () => {
  type Cases = {
    build: { name: string; root: string; path: string; frame?: string; expected: string }[];
    refuse: { name: string; url: string }[];
  };
  const cases = readJson(new URL("../../../schema/fixtures/open-link/cases.json", import.meta.url)) as Cases;

  test("has build and refuse cases", () => {
    expect(cases.build.length).toBeGreaterThan(0);
    expect(cases.refuse.length).toBeGreaterThan(0);
  });

  // The reader side of the encoding rule in the file's description: URLSearchParams must decode each expected URL back to its input.
  for (const entry of cases.build) {
    test(`build ${entry.name} decodes to its input`, () => {
      const url = new URL(entry.expected);
      expect([url.protocol, url.host]).toEqual(["doan:", "open"]);
      expect([...url.searchParams.keys()]).toEqual(entry.frame === undefined ? ["root", "canvas"] : ["root", "canvas", "frame"]);
      expect(url.searchParams.get("root")).toBe(entry.root);
      expect(url.searchParams.get("canvas")).toBe(entry.path);
      expect(url.searchParams.get("frame") ?? undefined).toBe(entry.frame);
    });
  }
});
