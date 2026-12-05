import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import type { Selection } from "../../../app/src/formats/types.ts";

// html and text are canvas content and may change under the same selection; identity is canvas, frame and element.
export function selectionKey(selection: Selection | null | undefined): string | null {
  if (!selection) return null;
  return `${selection.canvas.path}#${selection.frame?.id ?? ""}#${selection.element?.selector ?? ""}`;
}

// The app's selection as `doan active` reads it: the runtime file's socket, the same state the control tools see.
export async function readSelection(runtimeFile: string, root: string): Promise<Selection | null> {
  const runtime = JSON.parse(await readFile(runtimeFile, "utf8")) as { socket: string; token: string };
  const line = await new Promise<string>((resolve, reject) => {
    const socket = createConnection(runtime.socket);
    let data = "";
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("selection read timed out")); }, 5_000);
    socket.on("connect", () => socket.write(JSON.stringify({ v: 1, token: runtime.token, root }) + "\n"));
    socket.on("data", chunk => {
      data += String(chunk);
      const end = data.indexOf("\n");
      if (end >= 0) { clearTimeout(timer); socket.end(); resolve(data.slice(0, end)); }
    });
    socket.on("error", error => { clearTimeout(timer); reject(error); });
  });
  const reply = JSON.parse(line) as { ok: boolean; result?: { selection?: Selection }; error?: { message: string } };
  if (!reply.ok) throw new Error(`selection read refused: ${reply.error?.message ?? line}`);
  return reply.result?.selection ?? null;
}
