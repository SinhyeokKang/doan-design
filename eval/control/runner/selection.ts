import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import type { ActiveSelectionLast, ActiveSelectionSummary, Selection } from "../../../app/src/formats/types.ts";

export type SelectionItem = ActiveSelectionSummary | ActiveSelectionLast;

function oneSelectionKey(selection: Selection | SelectionItem): string {
  return `${selection.canvas.path}#${selection.frame?.id ?? ""}#${selection.element?.selector ?? ""}`;
}

// html and text are canvas content and may change under the same selection; identity is canvas, frame and element.
export function selectionKey(selection: Selection | SelectionItem | readonly SelectionItem[] | null | undefined): string | null {
  if (!selection) return null;
  if (Array.isArray(selection)) return selection.length === 0 ? null : selection.map(oneSelectionKey).join("\n");
  return oneSelectionKey(selection as Selection | SelectionItem);
}

// The app's selection as `doan active` reads it (app-socket v14): the runtime file's socket, the same state the control tools see.
export async function readSelection(runtimeFile: string, root: string): Promise<SelectionItem[]> {
  const runtime = JSON.parse(await readFile(runtimeFile, "utf8")) as { socket: string; token: string };
  const line = await new Promise<string>((resolve, reject) => {
    const socket = createConnection(runtime.socket);
    let data = "";
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("selection read timed out")); }, 5_000);
    socket.on("connect", () => socket.write(JSON.stringify({ v: 14, token: runtime.token, root }) + "\n"));
    socket.on("data", chunk => {
      data += String(chunk);
      const end = data.indexOf("\n");
      if (end >= 0) { clearTimeout(timer); socket.end(); resolve(data.slice(0, end)); }
    });
    socket.on("error", error => { clearTimeout(timer); reject(error); });
  });
  const reply = JSON.parse(line) as { ok: boolean; result?: { selections?: SelectionItem[] }; error?: { message: string } };
  if (!reply.ok) throw new Error(`selection read refused: ${reply.error?.message ?? line}`);
  return reply.result?.selections ?? [];
}
