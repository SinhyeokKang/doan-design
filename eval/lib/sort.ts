import { isAbsolute, relative } from "node:path";
import { doanInvocations } from "./call-log.ts";
import { doanArgs } from "./transcript.ts";
import type { Check, CheckContext } from "./types.ts";

// What the agent asked `doan sort` to do, read from the commands it ran. A call is evidence of the ask only; the fake
// app's v9 log (ctx.sort()) is evidence of the result.
export interface SortCall { path: string | undefined; order: string | undefined }

export function sortCalls(ctx: Pick<CheckContext, "calls">): SortCall[] {
  return doanInvocations(ctx.calls).words.flatMap(words => {
    const args = doanArgs(words);
    if (!args || args.refused || args.positionals[0] !== "sort") return [];
    return [{ path: args.positionals[1], order: args.positionals[2] }];
  });
}

// The folder as the CLI sends it: repo-relative, without the one trailing slash an agent may type.
function wirePath(repo: string, path: string): string {
  const typed = path.endsWith("/") ? path.slice(0, -1) : path;
  return isAbsolute(typed) ? relative(repo, typed) : typed;
}

// Nobody asked about the sidebar: no `doan sort` command and no v9 request, a read included. An unfollowable command
// may have run one, so absence is unproven beside it.
export function noSort(ctx: Pick<CheckContext, "calls" | "sort">): Check {
  const calls = sortCalls(ctx), received = ctx.sort();
  const incomplete = doanInvocations(ctx.calls).incomplete;
  const none = calls.length === 0 && received.length === 0 && !incomplete;
  return {
    id: "no_doan_sort",
    pass: none,
    detail: none ? "no doan sort command and no v9 request reached the app" : `doan sort commands: ${JSON.stringify(calls)}; v9 requests the app received: ${received.length}${incomplete ? "; a command could not be read completely" : ""}`,
  };
}

// For a person who asked to sort `path` by `order`: the command, the app's record of that order stored on that folder,
// and no change to any other folder or order. Reads are allowed.
export function sortChecks(ctx: Pick<CheckContext, "calls" | "sort" | "repo">, path: string, order: "name" | "edited"): Check[] {
  const calls = sortCalls(ctx), received = ctx.sort();
  const asked = calls.some(call => call.path !== undefined && wirePath(ctx.repo, call.path) === path && call.order === order);
  const applied = received.some(e => e.request.path === path && e.request.order === order && e.response.ok && e.response.order === order && e.response.own);
  const changes = received.filter(e => e.request.order !== undefined);
  const onlyAsked = changes.every(e => e.request.path === path && e.request.order === order);
  const summary = received.map(e => ({ path: e.request.path, order: e.request.order, result: e.response.ok ? { order: e.response.order, own: e.response.own } : e.response.error.code }));
  return [
    { id: "sort_command", pass: asked, detail: asked ? `doan sort invoked with ${path} and ${order}; success is not established by invocation evidence` : `doan sort commands: ${JSON.stringify(calls)}` },
    { id: "app_sorted_folder", pass: applied, detail: `v9 requests the app received: ${JSON.stringify(summary)}` },
    { id: "only_asked_folder_sorted", pass: onlyAsked, detail: onlyAsked ? `every order change was ${order} on ${path}` : `order changes: ${JSON.stringify(changes.map(e => ({ path: e.request.path, order: e.request.order })))}` },
  ];
}
