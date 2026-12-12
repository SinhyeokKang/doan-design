import { randomUUID } from "node:crypto";
import type { ControlCaller } from "./controlAuthority";
import type { ControlConnectorTarget, ControlConnectorAction, ControlConnectorRemoval } from "./mcpConnectors/service";
import type { Provider } from "./agentAuth/types";
import type { PreferencesPatch } from "./preferences";
import type { BuddyId } from "../renderer/buddies";

export type ControlStatus = "accepted" | "waiting_for_user" | "running" | "completed" | "partial" | "cancelled" | "blocked" | "failed";
export type ControlTerminal = "completed" | "partial" | "cancelled" | "blocked" | "failed";
export interface ControlExecution { status: ControlTerminal; data?: unknown }
export interface ControlReceipt { operationId: string; status: ControlStatus; targetCount?: number; requiresSourceTurnCompletion?: true; data?: unknown }
export interface ControlDisplayTarget { id: string; label: string; detail: string }
export type ControlViewChange = { kind: "command"; command: "zoomIn" | "zoomOut" | "actualSize" | "fit" | "zoomSelection" | "reload" } | { kind: "zoom"; scale: number } | { kind: "pan"; dx: number; dy: number } | { kind: "tool"; tool: "select" | "hand" };
export type ControlSelectionChange = { kind: "select"; anchor: { selector?: string; doanId?: string; frame?: string } } | { kind: "parent" | "clear" };
export interface ControlComposerTarget { conversationId: string; provider: Provider; generation: number; model: string | null }
export type ControlComposerChoice = { kind: "model"; value: string | null } | { kind: "effort"; value: string } | { kind: "fast"; on: boolean };
export type ControlProjectConfigChange = { kind: "token_choose" } | { kind: "token_clear" } | { kind: "serve_add" } | { kind: "source_add" } |
  { kind: "serve_remove"; path: string } | { kind: "source_relink"; source: { name?: string; remote: string } } |
  { kind: "source_remove"; source: { name?: string; remote: string } } | { kind: "storage"; value: "repo" | "local" } |
  { kind: "thumbnail_set"; path: string } | { kind: "thumbnail_clear" };
export type ControlDefaultChange = { kind: "inspect" } | { kind: "provider"; value: Provider | null; generation?: number } | { kind: "model"; value: string | null } | { kind: "effort"; value: string | null };
export type ControlConnectionAction = "signIn" | "reauth" | "signOut" | "check" | "cancel";
export type ControlUiAction =
  | { kind: "confirm_batch"; resource: "conversation" | "canvas"; root: string; targets: ControlDisplayTarget[] }
  | { kind: "read_view" }
  | { kind: "hide_ui"; hidden: boolean }
  | { kind: "remove_project"; root: string }
  | { kind: "recover_project"; root: string; action: "refresh" | "locate" }
  | { kind: "capture"; root: string; path: string; document: string; composerKey: string }
  | { kind: "defaults"; change: ControlDefaultChange; expected?: string }
  | { kind: "connector_reuse"; generation: number; enabled: boolean }
  | { kind: "connector_add"; url?: string }
  | { kind: "connector_remove"; target: ControlConnectorRemoval }
  | { kind: "connector"; target: ControlConnectorTarget; action: ControlConnectorAction }
  | { kind: "new_composer"; root: string; path?: string }
  | { kind: "recover_draft"; root: string; composerKey: string }
  | { kind: "restore_request"; root: string; conversationId: string }
  | { kind: "composer_choices"; root: string; conversationId: string }
  | { kind: "composer_choice"; root: string; target: ControlComposerTarget; change: ControlComposerChoice }
  | { kind: "view"; root: string; path: string; document: string; change: ControlViewChange }
  | { kind: "navigation"; destination: "home" | "overview" | "back" | "forward" | "quick_open" | "conversation"; root?: string; conversationId?: string }
  // documents/doc: the documents panel; a doc names a listed document of root's canvases, which the renderer shows only
  // when the shown canvas attaches it. Unfolding the panel ends Hide UI and saves it open.
  | { kind: "panels"; sidebar?: boolean; sidebarWidth?: number; inspector?: boolean; inspectorWidth?: number; conversation?: boolean; conversationWidth?: number; frameDrawer?: boolean; documents?: boolean; documentsWidth?: number; doc?: { root: string; path: string } }
  | { kind: "sidebar"; root?: string; expanded?: boolean; folders?: { paths: string[]; open: boolean }; slot?: number; sort?: { path: string; order: "name" | "name-desc" | "edited" }; collapseAll?: true }
  | { kind: "export"; root: string; path: string; format: "html" | "prototype" | "webp"; frame?: string; element?: string }
  | { kind: "selection"; root: string; path: string; document: string; change: ControlSelectionChange }
  | { kind: "tree"; root: string; path: string; document: string }
  | { kind: "copy_text"; root: string; path: string; document: string }
  | { kind: "read_text"; root: string; path: string; document: string }
  | { kind: "locate"; root: string; path: string; document: string; anchor: { selector?: string; doanId?: string; frame?: string } }
  | { kind: "settings"; section?: "general" | "agents" | "mcp" | "notifications" | "about"; provider?: Provider }
  | { kind: "preferences"; patch: Pick<PreferencesPatch, "notifications" | "updates" | "canvas"> }
  | { kind: "app_action"; action: "copy_details" | "test_notification" | "notification_settings" | "install" | "install_page" | "release_notes"; provider?: Provider }
  | { kind: "project_settings"; root: string }
  | { kind: "project_config"; root: string; expectedState: string; change: ControlProjectConfigChange }
  | { kind: "add_projects"; url?: string }
  | { kind: "buddy"; buddy: BuddyId }
  | { kind: "connection"; provider: Provider; action: ControlConnectionAction; expectedGeneration: number };
export interface ControlUiRequest { id: string; nonce: string; action: ControlUiAction }
// Agent-driven screen changes keep window order and focus; only a request that waits on the person's confirmation,
// input or a native picker brings the window forward.
export function controlRaisesWindow(action: ControlUiAction): boolean {
  switch (action.kind) {
    case "confirm_batch": case "remove_project": case "capture": case "connector_add": case "connector_remove": case "connector":
    case "restore_request": case "export": case "project_config": case "add_projects": case "buddy": return true;
    case "recover_project": return action.action === "locate";
    case "connection": return action.action === "signIn" || action.action === "reauth" || action.action === "signOut";
    default: return false;
  }
}
// admit: the request's own check, run again when the renderer starts the write; a throw blocks it with that code.
interface Operation { owner: Readonly<ControlCaller>; nonce: string; receipt: ControlReceipt; execute?: () => Promise<ControlExecution>; afterTurn?: true; ui?: true; present?: () => boolean; startFromUi?: true; admitted?: true; admit?: () => void }
// Identifies receipts that can no longer accept execution or cancellation.
const terminal = (status: ControlStatus): boolean => status !== "accepted" && status !== "waiting_for_user" && status !== "running";
// Accepts only final workflow phases from a private renderer reply.
const terminalReply = (value: unknown): value is ControlTerminal => value === "completed" || value === "partial" || value === "cancelled" || value === "blocked" || value === "failed";

// Owns operations independently of runner promises and accepts decisions only for the presented UI request.
export class ControlOperations {
  private operations = new Map<string, Operation>();
  constructor(private host: { authorize(caller: Readonly<ControlCaller>): void; present(request: ControlUiRequest): boolean; cancel(id: string): void }) {}

  // Main calls this only after its registered-window, main-frame and channel allowlist checks.
  async answer(value: unknown): Promise<boolean> {
    if (typeof value !== "object" || value === null || !("id" in value) || !("nonce" in value) || !("phase" in value) || typeof value.id !== "string" || typeof value.nonce !== "string") return false;
    if (value.phase === "begin") {
      const operation = this.owned(value.id, value.nonce);
      if (!operation || (operation.execute && !operation.startFromUi) || (operation.receipt.status !== "accepted" && operation.receipt.status !== "waiting_for_user")) return false;
      if (operation.admit) {
        try { operation.admit(); } catch (error) { operation.receipt.status = "blocked"; operation.receipt.data = { reason: error instanceof Error ? error.message : "failed" }; return false; }
      }
      operation.receipt.status = "running"; operation.admitted = true;
      if (operation.startFromUi && operation.execute) void this.execute(operation, operation.execute);
      return true;
    }
    if (value.phase === "waiting") this.waiting(value.id, value.nonce, "data" in value ? value.data : undefined);
    else if (value.phase === "confirm") { await this.confirm(value.id, value.nonce); return this.owned(value.id, value.nonce)?.receipt.status === "completed"; }
    else if (value.phase === "cancel") this.cancel(value.id, value.nonce);
    else if (value.phase === "complete" && "status" in value && terminalReply(value.status)) this.complete(value.id, value.nonce, "data" in value ? value.data : null, value.status);
    return true;
  }

  // Returns acceptance before an interactive or self-affecting workflow finishes.
  request(caller: Readonly<ControlCaller>, action: ControlUiAction, execute?: () => Promise<ControlExecution>, requiresSourceTurnCompletion = false, admit?: () => void): ControlReceipt {
    const fixed = structuredClone(action), operation = this.create(caller, fixed.kind === "confirm_batch" ? fixed.targets.length : undefined, requiresSourceTurnCompletion);
    operation.ui = true;
    if (execute) operation.execute = execute;
    if (admit) operation.admit = admit;
    const present = () => this.host.present({ id: operation.receipt.operationId, nonce: operation.nonce, action: fixed });
    if (requiresSourceTurnCompletion) { operation.afterTurn = true; operation.present = present; }
    else if (!present()) operation.receipt.status = "blocked";
    return { ...operation.receipt };
  }

  // A ready renderer admits a non-interactive domain action; confirmation-backed requests cannot use this path.
  startFromUi(caller: Readonly<ControlCaller>, action: ControlUiAction, execute: () => Promise<ControlExecution>): ControlReceipt {
    const operation = this.create(caller); operation.ui = true; operation.startFromUi = true; operation.execute = execute;
    if (!this.host.present({ id: operation.receipt.operationId, nonce: operation.nonce, action: structuredClone(action) })) operation.receipt.status = "blocked";
    return { ...operation.receipt };
  }

  // Defers non-interactive domain work until its acceptance can be returned to a self-affecting caller.
  run(caller: Readonly<ControlCaller>, execute: () => Promise<ControlExecution>): ControlReceipt {
    const operation = this.create(caller); operation.execute = execute;
    setImmediate(() => { if (!terminal(operation.receipt.status)) void this.execute(operation, execute); });
    return { ...operation.receipt };
  }

  // Source-dependent work begins only after its exact originating turn ends normally.
  afterTurn(caller: Readonly<ControlCaller>, execute: () => Promise<ControlExecution>, admit?: () => void): ControlReceipt {
    const operation = this.create(caller, undefined, true); operation.execute = execute; operation.afterTurn = true;
    try { admit?.(); } catch (error) { operation.receipt.status = "blocked"; throw error; }
    return { ...operation.receipt };
  }

  // Operation ownership and bounded retention are identical for direct and interactive requests.
  private create(caller: Readonly<ControlCaller>, targetCount?: number, requiresSourceTurnCompletion = false): Operation {
    this.host.authorize(caller);
    if (this.operations.size >= 1000) {
      for (const [id, operation] of this.operations) if (terminal(operation.receipt.status)) { this.operations.delete(id); break; }
      if (this.operations.size >= 1000) throw new Error("operation_limit");
    }
    const operationId = randomUUID(), nonce = randomUUID();
    const receipt: ControlReceipt = { operationId, status: "accepted",
      ...(targetCount !== undefined ? { targetCount } : {}), ...(requiresSourceTurnCompletion ? { requiresSourceTurnCompletion: true } : {}) };
    const operation: Operation = { owner: Object.freeze({ ...caller }), nonce, receipt };
    this.operations.set(operationId, operation);
    return operation;
  }

  // A later valid turn of the same conversation may read its operation; other conversations learn no result.
  get(caller: Readonly<ControlCaller>, id: string): ControlReceipt {
    const operation = this.operations.get(id);
    if (!operation || operation.owner.conversationId !== caller.conversationId) throw new Error("operation_not_found");
    return structuredClone(operation.receipt);
  }

  // The renderer acknowledges the actual current flow before a confirmation can execute a write.
  waiting(id: string, nonce: string, data?: unknown): void {
    const operation = this.owned(id, nonce);
    if (operation && (operation.receipt.status === "accepted" || (operation.receipt.status === "running" && !operation.execute))) { operation.receipt.status = "waiting_for_user"; if (data !== undefined) operation.receipt.data = structuredClone(data); }
  }

  // A confirmation starts the pinned domain callback once; UI replies never substitute its targets or result.
  async confirm(id: string, nonce: string): Promise<void> {
    const operation = this.owned(id, nonce);
    if (!operation?.execute || operation.receipt.status !== "waiting_for_user") return;
    await this.execute(operation, operation.execute);
  }

  // Returns this private confirmation’s domain receipt; other renderer requests cannot collect it.
  async confirmResult(value: unknown): Promise<ControlReceipt | null> {
    if (typeof value !== "object" || value === null || !("id" in value) || !("nonce" in value) || typeof value.id !== "string" || typeof value.nonce !== "string") return null;
    const operation = this.owned(value.id, value.nonce);
    if (!operation?.ui || !operation.execute || operation.startFromUi) return null;
    await this.confirm(value.id, value.nonce);
    return structuredClone(operation.receipt);
  }

  // Once execution begins, source runner loss cannot turn an actual write into a claimed rollback.
  private async execute(operation: Operation, execute: () => Promise<ControlExecution>): Promise<void> {
    operation.receipt.status = "running";
    try {
      const result = await execute();
      Object.assign(operation.receipt, result);
    } catch { operation.receipt.status = "failed"; }
  }

  // Completion is accepted only for a renderer-owned workflow, not an unexecuted destructive callback.
  complete(id: string, nonce: string, data: unknown, status: ControlTerminal = "completed"): void {
    const operation = this.owned(id, nonce);
    if (!operation || terminal(operation.receipt.status)) return;
    if (operation.execute && (status !== "blocked" || operation.receipt.status === "running")) return;
    operation.receipt.status = status; operation.receipt.data = data;
  }

  // Cancellation before a write leaves the domain untouched; a running callback keeps its actual outcome.
  cancel(id: string, nonce: string): void {
    const operation = this.owned(id, nonce);
    if (!operation || terminal(operation.receipt.status) || operation.receipt.status === "running") return;
    operation.receipt.status = "cancelled"; this.host.cancel(id);
  }

  // Stop cancels unapproved work; ordinary turn completion leaves an accepted app-owned operation available.
  turnEnded(conversationId: string, turnId: string, stopped: boolean): void {
    for (const [id, operation] of this.operations) {
      if (operation.owner.conversationId !== conversationId || operation.owner.turnId !== turnId) continue;
      if (stopped) this.cancel(id, operation.nonce);
      else if (operation.afterTurn && operation.receipt.status === "accepted" && operation.present) {
        const present = operation.present; delete operation.afterTurn; delete operation.present;
        if (!present()) operation.receipt.status = "blocked";
      } else if (operation.afterTurn && operation.execute && operation.receipt.status === "accepted") {
        delete operation.afterTurn;
        const execute = operation.execute;
        setImmediate(() => { if (!terminal(operation.receipt.status)) void this.execute(operation, execute); });
      }
    }
  }

  // A reloaded or closed renderer cannot confirm a request from its preceding document.
  rendererGone(): void {
    for (const operation of this.operations.values()) {
      if (!operation.ui || operation.afterTurn) continue;
      if ((operation.receipt.status === "accepted" || operation.receipt.status === "waiting_for_user") && !operation.admitted) operation.receipt.status = "blocked";
      else if (!terminal(operation.receipt.status) && !operation.execute) { operation.receipt.status = "failed"; operation.receipt.data = { reason: "renderer_lost", outcome: "unknown" }; }
    }
  }

  // The main renderer's request nonce is separate from the agent-facing operation ID.
  private owned(id: string, nonce: string): Operation | undefined {
    const operation = this.operations.get(id); return operation?.nonce === nonce ? operation : undefined;
  }
}
