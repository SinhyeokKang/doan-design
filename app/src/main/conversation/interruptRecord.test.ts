import { expect, it } from "vitest";
import { interruptRecord } from "./service";

const SOURCE = "aaaaaaaa-1111-4111-8111-111111111111";

it("adds the stopping conversation's id to an agent's stop", () => {
  expect(interruptRecord({ type: "interrupted", reason: "user" }, SOURCE)).toEqual({ type: "interrupted", reason: "user", by: SOURCE });
});

it("leaves the person's Stop and every other end without by", () => {
  expect(interruptRecord({ type: "interrupted", reason: "user" }, undefined)).toEqual({ type: "interrupted", reason: "user" });
  expect(interruptRecord({ type: "interrupted", reason: "appQuit" }, SOURCE)).toEqual({ type: "interrupted", reason: "appQuit" });
  expect(interruptRecord({ type: "turn.done" }, SOURCE)).toEqual({ type: "turn.done" });
});
