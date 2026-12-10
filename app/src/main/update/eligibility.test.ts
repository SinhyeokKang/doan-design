import { describe, expect, test } from "vitest";
import { updateEligibility, windowsInstallEligibility } from "./eligibility";

// Updates run only in a signed release build that carries its feed file and sits where agent setup would run
// (installEligibility). The automatic-check switch is not an input: a manual check still works with it off.
describe("updateEligibility", () => {
  test("a release build in Applications updates", () => {
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: true, install: "eligible" })).toEqual({ kind: "enabled" });
  });

  test("a development run never updates, feed file or not", () => {
    expect(updateEligibility({ isPackaged: false, hasFeedConfig: true, install: "dev" })).toEqual({ kind: "disabled", reason: "dev" });
    expect(updateEligibility({ isPackaged: false, hasFeedConfig: false, install: "eligible" })).toEqual({ kind: "disabled", reason: "dev" });
  });

  test("a copy agent setup refuses gives agent setup's reason, even with a feed file", () => {
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: true, install: "outside-applications" })).toEqual({ kind: "disabled", reason: "outside-applications" });
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: false, install: "translocated" })).toEqual({ kind: "disabled", reason: "translocated" });
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: true, install: "dev" })).toEqual({ kind: "disabled", reason: "dev" });
  });

  // A tester or local package build in Applications: agent setup runs there, so About has no notice to give the
  // reason, and the Version row says it itself.
  test("a build without the feed file in Applications is noFeed", () => {
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: false, install: "eligible" })).toEqual({ kind: "disabled", reason: "noFeed" });
  });
});

// Windows has no Applications folder: a copy updates, as agent setup runs, only where the per-user NSIS installer puts
// it (isInstalledLocation), so an unpacked or copied Doan.exe never replaces itself.
describe("windowsInstallEligibility", () => {
  const localAppData = "C:\\Users\\홍 길동\\AppData\\Local";
  test("the installed Doan.exe is eligible, whatever the case of its path", () => {
    expect(windowsInstallEligibility({ exePath: `${localAppData}\\Programs\\doan-app\\Doan.exe`, localAppData, isPackaged: true })).toBe("eligible");
    expect(windowsInstallEligibility({ exePath: "c:\\users\\홍 길동\\appdata\\local\\programs\\doan-app\\doan.exe", localAppData, isPackaged: true })).toBe("eligible");
  });

  test("a development run is dev, even from the install folder", () => {
    expect(windowsInstallEligibility({ exePath: `${localAppData}\\Programs\\doan-app\\Doan.exe`, localAppData, isPackaged: false })).toBe("dev");
  });

  test("a copy anywhere else, or with no LOCALAPPDATA, is outside the install folder", () => {
    for (const exePath of [
      "C:\\Users\\홍 길동\\Downloads\\win-unpacked\\Doan.exe",
      `${localAppData}\\Programs\\doan-app\\nested\\Doan.exe`,
      `${localAppData}\\Programs\\doan-app2\\Doan.exe`,
      "D:\\Doan\\Doan.exe",
    ]) expect(windowsInstallEligibility({ exePath, localAppData, isPackaged: true }), exePath).toBe("outside-applications");
    expect(windowsInstallEligibility({ exePath: `${localAppData}\\Programs\\doan-app\\Doan.exe`, localAppData: undefined, isPackaged: true })).toBe("outside-applications");
  });

  test("its answer feeds updateEligibility as agent setup's does", () => {
    const install = windowsInstallEligibility({ exePath: "D:\\Doan\\Doan.exe", localAppData, isPackaged: true });
    expect(updateEligibility({ isPackaged: true, hasFeedConfig: true, install })).toEqual({ kind: "disabled", reason: "outside-applications" });
  });
});
