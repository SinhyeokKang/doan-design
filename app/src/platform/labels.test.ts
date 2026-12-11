import { describe, expect, test } from "vitest";
import { ariaKeyShortcuts, baseName, childPath, deleteKey, deviceName, fileManagerName, isSecondaryPress, primaryModifier, shortcutLabel, trashName } from "./labels";

const key = (overrides: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) =>
  ({ key: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...overrides });

describe("primaryModifier", () => {
  test("is ⌘ (metaKey) on macOS and Ctrl (ctrlKey) on Windows", () => {
    expect(primaryModifier("darwin")).toBe("metaKey");
    expect(primaryModifier("win32")).toBe("ctrlKey");
  });
});

describe("shortcutLabel", () => {
  test("returns the macOS label unchanged on macOS", () => {
    for (const label of ["⌘1", "⌘0", "⇧2", "⌥L", "⇧⌘G", "⌘−", "⌘=", "⌘,", "⌘Return", "⌘K"]) expect(shortcutLabel(label, "darwin")).toBe(label);
  });
  test("spells modifiers as Ctrl, Alt and Shift on Windows, in Windows order", () => {
    expect(shortcutLabel("⌘1", "win32")).toBe("Ctrl+1");
    expect(shortcutLabel("⇧2", "win32")).toBe("Shift+2");
    expect(shortcutLabel("⌥L", "win32")).toBe("Alt+L");
    expect(shortcutLabel("⇧⌘G", "win32")).toBe("Ctrl+Shift+G");
    expect(shortcutLabel("⌥⇧⌘K", "win32")).toBe("Ctrl+Alt+Shift+K");
    expect(shortcutLabel("⌘−", "win32")).toBe("Ctrl+−");
    expect(shortcutLabel("⌘,", "win32")).toBe("Ctrl+,");
  });
  test("reads ⌃ as Ctrl and never repeats it beside ⌘", () => {
    expect(shortcutLabel("⌃⌘F", "win32")).toBe("Ctrl+F");
    expect(shortcutLabel("⌃Tab", "win32")).toBe("Ctrl+Tab");
  });
  test("names Return, Delete and Escape keys the Windows way", () => {
    expect(shortcutLabel("⌘Return", "win32")).toBe("Ctrl+Enter");
    expect(shortcutLabel("⌘↩", "win32")).toBe("Ctrl+Enter");
    expect(shortcutLabel("⌘⌫", "win32")).toBe("Ctrl+Backspace");
    expect(shortcutLabel("⌘⌦", "win32")).toBe("Ctrl+Delete");
    expect(shortcutLabel("⎋", "win32")).toBe("Esc");
  });
  test("leaves a label without modifiers as it is", () => {
    expect(shortcutLabel("V", "win32")).toBe("V");
    expect(shortcutLabel("Esc", "win32")).toBe("Esc");
    expect(shortcutLabel("", "win32")).toBe("");
  });
});

describe("ariaKeyShortcuts", () => {
  test("keeps Meta on macOS and names Control on Windows", () => {
    expect(ariaKeyShortcuts("Shift+Meta+G", "darwin")).toBe("Shift+Meta+G");
    expect(ariaKeyShortcuts("Shift+Meta+G", "win32")).toBe("Shift+Control+G");
    expect(ariaKeyShortcuts("Meta+G Meta+Enter", "win32")).toBe("Control+G Control+Enter");
    expect(ariaKeyShortcuts("Escape", "win32")).toBe("Escape");
  });
});

describe("names", () => {
  test("deviceName is Mac on macOS and PC on Windows", () => {
    expect(deviceName("darwin")).toBe("Mac");
    expect(deviceName("win32")).toBe("PC");
  });
  test("fileManagerName is Finder on macOS and File Explorer on Windows", () => {
    expect(fileManagerName("darwin")).toBe("Finder");
    expect(fileManagerName("win32")).toBe("File Explorer");
  });
  test("trashName is Trash on macOS and Recycle Bin on Windows", () => {
    expect(trashName("darwin")).toBe("Trash");
    expect(trashName("win32")).toBe("Recycle Bin");
  });
});

describe("isSecondaryPress", () => {
  test("the right button is secondary on both platforms", () => {
    expect(isSecondaryPress({ button: 2, ctrlKey: false }, "darwin")).toBe(true);
    expect(isSecondaryPress({ button: 2, ctrlKey: false }, "win32")).toBe(true);
  });
  test("Ctrl-click is secondary only on macOS", () => {
    expect(isSecondaryPress({ button: 0, ctrlKey: true }, "darwin")).toBe(true);
    expect(isSecondaryPress({ button: 0, ctrlKey: true }, "win32")).toBe(false);
  });
  test("a plain primary press or a middle press is not secondary", () => {
    expect(isSecondaryPress({ button: 0, ctrlKey: false }, "darwin")).toBe(false);
    expect(isSecondaryPress({ button: 1, ctrlKey: true }, "darwin")).toBe(false);
    expect(isSecondaryPress({ button: 0, ctrlKey: false }, "win32")).toBe(false);
  });
});

describe("deleteKey", () => {
  test("macOS: Backspace and Delete delete a char, ⌥ a word, ⌘ a line", () => {
    expect(deleteKey(key({ key: "Backspace" }), "darwin")).toEqual({ backward: true, unit: "char" });
    expect(deleteKey(key({ key: "Backspace", altKey: true }), "darwin")).toEqual({ backward: true, unit: "word" });
    expect(deleteKey(key({ key: "Backspace", metaKey: true }), "darwin")).toEqual({ backward: true, unit: "line" });
    expect(deleteKey(key({ key: "Delete" }), "darwin")).toEqual({ backward: false, unit: "char" });
    expect(deleteKey(key({ key: "Delete", altKey: true }), "darwin")).toEqual({ backward: false, unit: "word" });
    expect(deleteKey(key({ key: "Delete", metaKey: true }), "darwin")).toEqual({ backward: false, unit: "line" });
  });
  test("macOS: Ctrl+Backspace is still a char, as before", () => {
    expect(deleteKey(key({ key: "Backspace", ctrlKey: true }), "darwin")).toEqual({ backward: true, unit: "char" });
  });
  test("macOS: the emacs keys Ctrl+H and Ctrl+D delete a char, and only with Ctrl alone", () => {
    expect(deleteKey(key({ key: "h", ctrlKey: true }), "darwin")).toEqual({ backward: true, unit: "char" });
    expect(deleteKey(key({ key: "d", ctrlKey: true }), "darwin")).toEqual({ backward: false, unit: "char" });
    expect(deleteKey(key({ key: "h", ctrlKey: true, shiftKey: true }), "darwin")).toBeNull();
    expect(deleteKey(key({ key: "d", ctrlKey: true, altKey: true }), "darwin")).toBeNull();
    expect(deleteKey(key({ key: "h" }), "darwin")).toBeNull();
  });
  test("Windows: Ctrl+Backspace and Ctrl+Delete delete a word", () => {
    expect(deleteKey(key({ key: "Backspace", ctrlKey: true }), "win32")).toEqual({ backward: true, unit: "word" });
    expect(deleteKey(key({ key: "Delete", ctrlKey: true }), "win32")).toEqual({ backward: false, unit: "word" });
    expect(deleteKey(key({ key: "Backspace" }), "win32")).toEqual({ backward: true, unit: "char" });
    expect(deleteKey(key({ key: "Delete" }), "win32")).toEqual({ backward: false, unit: "char" });
  });
  test("Windows: the emacs keys are not delete keys", () => {
    expect(deleteKey(key({ key: "h", ctrlKey: true }), "win32")).toBeNull();
    expect(deleteKey(key({ key: "d", ctrlKey: true }), "win32")).toBeNull();
  });
  test("other keys are not delete keys", () => {
    expect(deleteKey(key({ key: "a" }), "darwin")).toBeNull();
    expect(deleteKey(key({ key: "Enter", ctrlKey: true }), "win32")).toBeNull();
  });
});

describe("baseName", () => {
  test("macOS: the last /-segment, trailing slashes dropped", () => {
    expect(baseName("/Users/홍길동/My Project", "darwin")).toBe("My Project");
    expect(baseName("/Users/ada/repo/", "darwin")).toBe("repo");
    expect(baseName("/", "darwin")).toBe("/");
    // A backslash is a legal character in a macOS name.
    expect(baseName("/Users/ada/a\\b", "darwin")).toBe("a\\b");
  });
  test("Windows: either separator, trailing ones dropped, a drive root kept", () => {
    expect(baseName("C:\\Users\\홍길동\\My Project", "win32")).toBe("My Project");
    expect(baseName("C:/Users/홍길동/디자인 시안/", "win32")).toBe("디자인 시안");
    expect(baseName("D:\\repo\\\\", "win32")).toBe("repo");
    expect(baseName("C:\\", "win32")).toBe("C:\\");
  });
  test("a bare name is itself", () => {
    expect(baseName("repo", "darwin")).toBe("repo");
    expect(baseName("repo", "win32")).toBe("repo");
  });
});

describe("childPath", () => {
  test("joins with the platform separator without doubling it", () => {
    expect(childPath("/Users/ada", "My Project", "darwin")).toBe("/Users/ada/My Project");
    expect(childPath("/Users/ada/", "repo", "darwin")).toBe("/Users/ada/repo");
    expect(childPath("C:\\Users\\홍길동", "디자인 시안", "win32")).toBe("C:\\Users\\홍길동\\디자인 시안");
    expect(childPath("C:\\", "repo", "win32")).toBe("C:\\repo");
    expect(childPath("D:/work/", "repo", "win32")).toBe("D:/work\\repo");
  });
});
