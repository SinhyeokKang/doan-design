export function add(list: readonly string[], path: string): string[] {
  return list.includes(path) ? [...list] : [...list, path];
}

export function remove(list: readonly string[], path: string): string[] {
  return list.filter((entry) => entry !== path);
}

// A broken folders.json must not keep the app from starting, so anything unexpected starts empty. A repeated path is
// kept once, as `add` does, so one folder never gets two keys and watchers.
export function load(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) return [];
  return [...new Set(value.filter((entry) => entry !== ""))];
}

// Locate swaps a missing folder for the one picked, in place. If the picked folder is stored elsewhere already, only
// the old entry goes, so one folder never gets two keys and watchers.
export function replaceAt(list: readonly string[], from: string, to: string): string[] {
  if (!list.includes(from) || from === to) return [...list];
  if (list.includes(to)) return remove(list, from);
  return list.map((entry) => (entry === from ? to : entry));
}

// A reorder must hold exactly the saved roots: shell's reorder drops a root missing from the list without detaching it.
export function acceptOrder(current: readonly string[], next: readonly string[]): boolean {
  const set = new Set(next);
  return set.size === next.length && next.length === current.length && current.every(path => set.has(path));
}
