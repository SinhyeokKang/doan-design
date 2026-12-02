import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BUNDLED_STUB = readFileSync(join(__dirname, "SKILL.md"), "utf8");
// An earlier stub without design presets; existing installs hold these bytes.
const PRESET_LESS_STUB = readFileSync(join(__dirname, "fixtures/SKILL-c994913.md"), "utf8");
test("the bundled stub points to design presets through the guide without listing them", () => {
  for (const text of ["doan skill", "doan design-skill", "doan design-skill <id>", "[doan:skill] end of guide"]) expect(BUNDLED_STUB).toContain(text);
  for (const preset of ["clarify", "context", "polish"]) expect(BUNDLED_STUB).not.toContain(preset);
  expect(BUNDLED_STUB).not.toBe(PRESET_LESS_STUB);
});
// Without `doan skill` the guide's failure rule is unreachable, so the stub must carry it (U-010).
test("the bundled stub says what to do when `doan skill` fails", () => {
  for (const text of ["If `doan skill` fails", "were not applied", "open Doan from Applications", "Settings… > About", "other Doan binaries", "Doan's source files", "Doan app's conversation instructions"]) expect(BUNDLED_STUB).toContain(text);
  expect(BUNDLED_STUB.split("\n").length).toBeLessThanOrEqual(20);
});
// Another skill or workflow can drive a .doan/ edit, so the description must name the files, not only the tool.
test("the bundled stub describes any .doan edit as its trigger", () => {
  expect(BUNDLED_STUB).toContain(
    "description: Create and revise design canvases with the doan CLI and app. Use it whenever you create or edit files under .doan/ (canvases, design systems, assets), even when another skill or workflow drives the work.\n",
  );
});
test("the bundled stub reaches Doan only through the shell", () => {
  expect(BUNDLED_STUB.toLowerCase()).not.toContain("mcp");
});
