import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { scriptTokens } from "./script-tokens.ts";

function imageResult(value: unknown): boolean {
  if (typeof value === "string" && value.trimStart().startsWith("[")) {
    try { return imageResult(JSON.parse(value)); } catch { return false; }
  }
  if (!Array.isArray(value)) return false;
  return value.some(block => block?.type === "image" && block.source?.type === "base64" && !!block.source.data
    || block?.type === "input_image" && typeof block.image_url === "string" && block.image_url.startsWith("data:image/"));
}

// Only attribute a batch's returned image when the script forwards one literal view_image result.
function forwardedPath(source: string): string | undefined {
  const tokens = scriptTokens(source);
  const call = "await tools . view_image ( { path : <path> } )";
  const script = tokens.map(token => /^["'`]/.test(token) ? "<path>" : token).join(" ").replace(/ ;$/, "");
  if (!script.includes(call)) return;
  const shape = script.replace(call, "<view>");
  const direct = shape === "image ( <view> )" || shape === "image ( ( <view> ) . image_url )";
  const assigned = /^(?:const|let|var) ([$\w]+) = <view>(?: ;)? image \( \1 \. image_url \)$/.test(shape);
  const destructured = /^(?:const|let|var) \{ image_url(?: : ([$\w]+))? \} = <view>(?: ;)? image \( ([$\w]+) \)$/.exec(shape);
  const forwardsUrl = destructured && (destructured[1] ?? "image_url") === destructured[2];
  if (!direct && !assigned && !forwardsUrl) return;
  const literal = tokens[tokens.findIndex((token, i) => token === "view_image" && tokens[i - 1] === ".") + 5]!;
  if (literal.startsWith('"')) {
    try { return JSON.parse(literal); } catch { return; }
  }
  if (!literal.includes("\\") && !literal.includes("${")) return literal.slice(1, -1);
}

export interface ObservedImage { path: string; sha256: string }

function returnedPng(value: unknown): string | undefined {
  if (!Array.isArray(value)) return;
  const images = value.filter(block => block?.type === "input_image");
  if (images.length !== 1 || typeof images[0].image_url !== "string") return;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(images[0].image_url);
  if (match) return createHash("sha256").update(Buffer.from(match[1]!, "base64")).digest("hex");
}

// ImageView completions have no outer call ID. Only a single non-overlapping call and one returned image identify a view.
export function imageEvidence(transcript: string) {
  const pending = new Map<string, string>(), paths = new Set<string>();
  const open = new Map<string, { batch: boolean; shared: boolean; viewed: string[] }>();
  const observed: ObservedImage[] = [];
  const finish = (id: string, value: unknown) => {
    const path = pending.get(id);
    if (path && imageResult(value)) paths.add(path);
    pending.delete(id);
  };
  for (const line of transcript.split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (Array.isArray(event?.message?.content)) for (const block of event.message.content) {
      if (event.type === "assistant" && block?.type === "tool_use" && block.name === "Read"
        && typeof block.id === "string" && typeof block.input?.file_path === "string") pending.set(block.id, block.input.file_path);
      if (event.type === "user" && block?.type === "tool_result") finish(block.tool_use_id, block.is_error ? null : block.content);
    }
    const p = event?.payload;
    if (event?.type === "event_msg" && p?.type === "item_completed" && p.item?.type === "ImageView") {
      for (const window of open.values()) window.viewed.push(p.item.path);
    }
    if (event?.type !== "response_item" || typeof p?.call_id !== "string") continue;
    if (p.type === "custom_tool_call" || p.type === "function_call") {
      for (const window of open.values()) window.shared = true;
      open.set(p.call_id, { batch: p.type === "custom_tool_call" && /^(?:functions\.)?exec$/.test(p.name),
        shared: open.size > 0, viewed: [] });
    }
    if (p.type === "function_call" && /^(?:functions\.)?view_image$/.test(p.name)) {
      try { const { path } = JSON.parse(p.arguments); if (typeof path === "string") pending.set(p.call_id, path); }
      catch { /* Incomplete arguments contain no path evidence. */ }
    }
    if (p.type === "custom_tool_call" && /^(?:functions\.)?exec$/.test(p.name) && typeof p.input === "string") {
      const path = forwardedPath(p.input);
      if (path) pending.set(p.call_id, path);
    }
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      const window = open.get(p.call_id);
      if (window?.batch && window.viewed.length) {
        pending.delete(p.call_id);
        const uri = window.viewed[0];
        if (!window.shared && window.viewed.length === 1 && typeof uri === "string" && uri.startsWith("file://") && p.type === "custom_tool_call_output") {
          const sha256 = returnedPng(p.output);
          if (sha256) {
            try { observed.push({ path: fileURLToPath(uri), sha256 }); } catch { /* A nonlocal URI cannot be the tile. */ }
          }
        }
      } else finish(p.call_id, p.output);
      open.delete(p.call_id);
    }
  }
  return { paths: [...paths], observed };
}
