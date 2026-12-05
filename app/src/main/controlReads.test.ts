import { expect, it } from "vitest";
import { ControlReads } from "./controlReads";

it("binds read marking to the inspected resource and originating conversation", () => {
  const reads = new ControlReads();
  const token = reads.capture("caller", { kind: "conversation", root: "/repo", id: "target", seq: 12 });
  expect(reads.resolve("caller", token, "conversation", "/repo", "target")).toEqual({ kind: "conversation", root: "/repo", id: "target", seq: 12 });
  for (const [owner, root, id] of [["other", "/repo", "target"], ["caller", "/other", "target"], ["caller", "/repo", "another"]]) {
    expect(() => reads.resolve(owner!, token, "conversation", root!, id!)).toThrow("read_snapshot_expired");
  }
  expect(() => reads.resolve("caller", token, "canvas", "/repo", "target")).toThrow("read_snapshot_expired");
});

it("retains the inspected sequence rather than replacing it with a later event's sequence", () => {
  const reads = new ControlReads();
  const old = reads.capture("caller", { kind: "conversation", root: "/repo", id: "target", seq: 12 });
  reads.capture("caller", { kind: "conversation", root: "/repo", id: "target", seq: 13 });
  const inspected = reads.resolve("caller", old, "conversation", "/repo", "target");
  expect(inspected.kind === "conversation" && inspected.seq).toBe(12);
});
