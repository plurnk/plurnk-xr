/**
 * {§xr-watch-plane} Pure, DOM-free, OTM-free Watch Plane level-state records,
 * canonical address/summary helpers, and snapshot hydration.
 */

export const WATCH_STREAM_EVENTS = Object.freeze([
    "notifications/snapshot",
    "notifications/resync",
    "service/hibernating",
    "workspace/created",
    "workspace/renamed",
    "workspace/archived",
    "workspace/deleted",
    "config/changed",
    "functionality/changed",
    "session/created",
    "session/archived",
    "session/deleted",
    "session/titled",
    "session/policy",
    "session/replied",
    "loop/started",
    "loop/parked",
    "loop/proposal",
    "loop/interaction",
    "loop/gate-settled",
    "loop/terminated",
    "stream/concluded",
    "notice/event",
]);

/**
 * @typedef {{
 *   readonly id: number,
 *   readonly coordinate?: string,
 *   readonly completion?: 200 | 499,
 *   readonly at?: number,
 *   readonly excerpt?: string,
 *   readonly continued?: boolean,
 * }} WatchReply
 */

/**
 * @typedef {{
 *   readonly id: number,
 *   readonly name: string,
 *   readonly projectRoot: string | null,
 *   readonly projectLabel: string | null,
 *   readonly archived: boolean,
 *   readonly order: number,
 * }} WatchWorkspace
 */

/**
 * @typedef {{
 *   readonly workspaceId: number,
 *   readonly workspaceName: string,
 *   readonly projectRoot: string | null,
 *   readonly projectLabel: string | null,
 *   readonly id: number,
 *   readonly name: string,
 *   readonly parentSessionId: number | null,
 *   readonly parentName: string | null,
 *   readonly parentOrigin: "model" | "_plurnk" | null,
 *   readonly kind: "root" | "work" | "fork",
 *   readonly lifecycle: string,
 *   readonly gates: number,
 *   readonly archived: boolean,
 *   readonly opening?: string,
 *   readonly title?: string,
 *   readonly persona?: string,
 *   readonly reply: WatchReply | null,
 * }} WatchSession
 */

/**
 * @typedef {{
 *   readonly key: string,
 *   readonly kind: "proposal" | "interaction",
 *   readonly workspaceId: number,
 *   readonly sessionId: number,
 *   readonly itemId: number,
 *   readonly address: string,
 *   readonly summary: string,
 *   readonly op?: string,
 *   readonly expiresAt?: string,
 * }} WatchGate
 */

/**
 * @typedef {{
 *   readonly epoch: string | null,
 *   readonly lastEventId: number,
 *   readonly hydrated: boolean,
 *   readonly omitted: number,
 *   readonly nextWorkspaceOrder: number,
 *   readonly workspaces: ReadonlyMap<number, WatchWorkspace>,
 *   readonly sessions: ReadonlyMap<string, WatchSession>,
 *   readonly gates: ReadonlyMap<string, WatchGate>,
 * }} WatchState
 */

/**
 * @typedef {(
 *   | {
 *       readonly kind: "activity",
 *       readonly timestamp: number,
 *       readonly workspaceId: number,
 *       readonly sessionId: number,
 *       readonly address: string,
 *       readonly source: "loop/started" | "stream/concluded",
 *       readonly detail?: string,
 *     }
 *   | {
 *       readonly kind: "gate-opened",
 *       readonly timestamp: number,
 *       readonly workspaceId: number,
 *       readonly sessionId: number,
 *       readonly address: string,
 *       readonly gateKey: string,
 *       readonly gateKind: "proposal" | "interaction",
 *       readonly summary: string,
 *     }
 *   | {
 *       readonly kind: "gate-settled",
 *       readonly timestamp: number,
 *       readonly workspaceId: number,
 *       readonly sessionId: number,
 *       readonly address: string,
 *       readonly gateKey: string,
 *       readonly gateKind: "proposal" | "interaction",
 *       readonly resolution: string,
 *     }
 *   | {
 *       readonly kind: "replied",
 *       readonly timestamp: number,
 *       readonly workspaceId: number,
 *       readonly sessionId: number,
 *       readonly address: string,
 *       readonly completion: 200 | 499,
 *       readonly excerpt: string,
 *     }
 *   | {
 *       readonly kind: "terminated",
 *       readonly timestamp: number,
 *       readonly workspaceId: number,
 *       readonly sessionId: number,
 *       readonly address: string,
 *       readonly status: number,
 *       readonly lifecycle: string,
 *     }
 *   | {
 *       readonly kind: "notice",
 *       readonly timestamp: number,
 *       readonly workspaceId: number | null,
 *       readonly sessionId: number | null,
 *       readonly address: string | null,
 *       readonly level: string,
 *       readonly message: string,
 *     }
 * )} SalienceCue
 */

/**
 * @typedef {{
 *   readonly state: WatchState,
 *   readonly changed: boolean,
 *   readonly resyncRequired: boolean,
 *   readonly cues: readonly SalienceCue[],
 * }} WatchReduceOutcome
 */

const SUMMARY_MAX_CHARS = 96;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value @returns {"root" | "work" | "fork" | null} */
export const asSessionKind = (value) => (value === "root" || value === "work" || value === "fork" ? value : null);

/** @param {unknown} value @returns {"model" | "_plurnk" | null} */
export const asSessionOrigin = (value) => (value === "model" || value === "_plurnk" ? value : null);

/** @param {number} workspaceId @param {number} sessionId */
export const watchSessionKey = (workspaceId, sessionId) => `${workspaceId}:${sessionId}`;

/** @param {"proposal" | "interaction"} kind @param {number} workspaceId @param {number} itemId */
export const watchGateKey = (kind, workspaceId, itemId) => `${kind}:${workspaceId}:${itemId}`;

/** @param {string} workspaceName @param {string} sessionName */
export const formatSessionAddress = (workspaceName, sessionName) => `${workspaceName}#${sessionName}`;

/** @param {string} lifecycle */
export const isActiveLifecycle = (lifecycle) =>
    lifecycle === "running" || lifecycle === "queued" || lifecycle === "parked";

/** @param {number} status */
export function lifecycleOfLoopStatus(status) {
    if (status === 100) return "queued";
    if (status === 102) return "running";
    if (status === 202) return "parked";
    if (status === 499) return "cancelled";
    if (status >= 400) return "failed";
    return "completed";
}

/**
 * Collapse whitespace and bound a single-line human summary for peripheral Pop-Up callouts.
 * @param {string} raw
 * @param {number} [maxChars]
 */
export function compactSingleLine(raw, maxChars = SUMMARY_MAX_CHARS) {
    const collapsed = raw.replaceAll(/\s+/gu, " ").trim();
    const codePoints = [...collapsed];
    if (codePoints.length <= maxChars) return collapsed;
    return `${codePoints.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}

/**
 * Extract a concise single-line summary from a `ProposalProjection` payload.
 * @param {Record<string, unknown>} proposal
 */
export function summarizeProposalGate(proposal) {
    const op = typeof proposal.op === "string" && proposal.op.trim() !== "" ? proposal.op.trim() : "proposal";
    if (isRecord(proposal.subject)) {
        if (proposal.subject.type === "command" && typeof proposal.subject.command === "string") {
            const cmd = compactSingleLine(proposal.subject.command);
            if (cmd !== "") return `${op}: ${cmd}`;
        }
        if (proposal.subject.type === "tool_call" && typeof proposal.subject.title === "string") {
            const title = compactSingleLine(proposal.subject.title);
            if (title !== "") return title;
        }
    }
    if (isRecord(proposal.target)) {
        const scheme = typeof proposal.target.scheme === "string" ? proposal.target.scheme : "";
        const authority = typeof proposal.target.authority === "string" ? proposal.target.authority : "";
        const pathname = typeof proposal.target.pathname === "string" ? proposal.target.pathname : "";
        const uri = compactSingleLine(`${scheme ? `${scheme}://` : ""}${authority}${pathname}`);
        if (uri !== "") return `${op} ${uri}`;
    }
    return op;
}

/**
 * Extract a concise single-line summary from a `ClientInteractionProjection` payload.
 * @param {Record<string, unknown>} interaction
 */
export function summarizeInteractionGate(interaction) {
    if (isRecord(interaction.request)) {
        const tool = typeof interaction.request.toolName === "string" ? interaction.request.toolName.trim() : "";
        const msg = typeof interaction.request.message === "string" ? compactSingleLine(interaction.request.message) : "";
        if (tool && msg) return `${tool}: ${msg}`;
        if (msg) return msg;
        if (tool) return tool;
    }
    return "awaiting input";
}

/** @param {unknown} raw @returns {WatchReply | null} */
export function parseWatchReply(raw) {
    if (!isRecord(raw) || typeof raw.id !== "number") return null;
    const completion = raw.completion === 200 || raw.completion === 499 ? raw.completion : undefined;
    const rawExcerpt = typeof raw.excerpt === "string" ? compactSingleLine(raw.excerpt, 140) : "";
    const excerpt = rawExcerpt !== "" && raw.continued === true && !rawExcerpt.endsWith("…")
        ? `${rawExcerpt}…`
        : rawExcerpt;
    return {
        id: raw.id,
        ...(typeof raw.coordinate === "string" ? { coordinate: raw.coordinate } : {}),
        ...(completion !== undefined ? { completion } : {}),
        ...(typeof raw.at === "number" ? { at: raw.at } : {}),
        ...(excerpt !== "" ? { excerpt } : {}),
        ...(typeof raw.continued === "boolean" ? { continued: raw.continued } : {}),
    };
}

/**
 * @param {number} workspaceId
 * @param {number} sessionId
 * @param {ReadonlyMap<string, WatchGate>} gates
 */
export function countSessionGates(workspaceId, sessionId, gates) {
    let count = 0;
    for (const gate of gates.values()) {
        if (gate.workspaceId === workspaceId && gate.sessionId === sessionId) count += 1;
    }
    return count;
}

/**
 * @param {number} workspaceId
 * @param {ReadonlySet<number>} sessionIds
 * @param {ReadonlyMap<string, WatchGate>} gates
 */
export function removeSessionGates(workspaceId, sessionIds, gates) {
    let removedAny = false;
    const nextGates = new Map(gates);
    for (const [key, gate] of gates) {
        if (gate.workspaceId === workspaceId && sessionIds.has(gate.sessionId)) {
            nextGates.delete(key);
            removedAny = true;
        }
    }
    return { nextGates, removedAny };
}

/**
 * {§xr-watch-plane} Create an initial unhydrated `WatchState`.
 * @returns {WatchState}
 */
export function createWatchState() {
    return {
        epoch: null,
        lastEventId: 0,
        hydrated: false,
        omitted: 0,
        nextWorkspaceOrder: 0,
        workspaces: new Map(),
        sessions: new Map(),
        gates: new Map(),
    };
}

/**
 * {§xr-watch-plane} Hydrate `WatchState` from a `notifications/snapshot` payload without emitting edge cues.
 * @param {Record<string, unknown>} data
 * @param {number | null} [defaultWorkspaceId]
 * @returns {WatchState}
 */
export function hydrateWatchState(data, defaultWorkspaceId = null) {
    /** @type {Map<number, WatchWorkspace>} */
    const workspaces = new Map();
    let order = 0;
    const rawWorkspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
    for (const ws of rawWorkspaces) {
        if (!isRecord(ws) || typeof ws.id !== "number" || typeof ws.name !== "string") continue;
        const projRoot = typeof ws.projectRoot === "string" ? ws.projectRoot : null;
        const projLabel = typeof ws.projectLabel === "string" ? ws.projectLabel : projRoot;
        workspaces.set(ws.id, {
            id: ws.id,
            name: ws.name,
            projectRoot: projRoot,
            projectLabel: projLabel,
            archived: false,
            order: order++,
        });
    }

    /** @type {Map<number, { workspaceId: number, name: string }>} */
    const sessionInfoById = new Map();
    const rawSessions = Array.isArray(data.sessions) ? data.sessions : [];
    for (const s of rawSessions) {
        if (isRecord(s) && typeof s.id === "number" && typeof s.workspaceId === "number" && typeof s.name === "string") {
            sessionInfoById.set(s.id, { workspaceId: s.workspaceId, name: s.name });
        }
    }

    /** @type {Map<string, WatchGate>} */
    const gates = new Map();
    const rawProposals = Array.isArray(data.proposals) ? data.proposals : [];
    for (const item of rawProposals) {
        if (!isRecord(item) || typeof item.logEntryId !== "number" || typeof item.sessionId !== "number") continue;
        if (isRecord(item.disposition) && item.disposition.decision !== "review") continue;
        const sessInfo = sessionInfoById.get(item.sessionId);
        const wsId = sessInfo?.workspaceId ?? defaultWorkspaceId;
        if (wsId === null) continue;
        const wsName = workspaces.get(wsId)?.name ?? String(wsId);
        const sessName = typeof item.session === "string" && item.session !== ""
            ? item.session
            : (sessInfo?.name ?? `session-${item.sessionId}`);
        const key = watchGateKey("proposal", wsId, item.logEntryId);
        gates.set(key, {
            key,
            kind: "proposal",
            workspaceId: wsId,
            sessionId: item.sessionId,
            itemId: item.logEntryId,
            address: formatSessionAddress(wsName, sessName),
            summary: summarizeProposalGate(item),
            ...(typeof item.op === "string" ? { op: item.op } : {}),
            ...(typeof item.expiresAt === "string" ? { expiresAt: item.expiresAt } : {}),
        });
    }

    const rawInteractions = Array.isArray(data.interactions) ? data.interactions : [];
    for (const item of rawInteractions) {
        if (!isRecord(item) || typeof item.interactionId !== "number" || typeof item.sessionId !== "number") continue;
        const sessInfo = sessionInfoById.get(item.sessionId);
        const wsId = sessInfo?.workspaceId ?? defaultWorkspaceId;
        if (wsId === null) continue;
        const wsName = workspaces.get(wsId)?.name ?? String(wsId);
        const sessName = sessInfo?.name ?? `session-${item.sessionId}`;
        const key = watchGateKey("interaction", wsId, item.interactionId);
        gates.set(key, {
            key,
            kind: "interaction",
            workspaceId: wsId,
            sessionId: item.sessionId,
            itemId: item.interactionId,
            address: formatSessionAddress(wsName, sessName),
            summary: summarizeInteractionGate(item),
        });
    }

    /** @type {Map<string, WatchSession>} */
    const sessions = new Map();
    for (const s of rawSessions) {
        if (!isRecord(s) || typeof s.id !== "number" || typeof s.workspaceId !== "number" || typeof s.name !== "string") {
            continue;
        }
        const ws = workspaces.get(s.workspaceId);
        const wsName = typeof s.workspaceName === "string" ? s.workspaceName : (ws?.name ?? String(s.workspaceId));
        const projRoot = ws?.projectRoot ?? (typeof s.projectRoot === "string" ? s.projectRoot : null);
        const projLabel = ws?.projectLabel ?? (typeof s.projectLabel === "string" ? s.projectLabel : projRoot);
        const parentSessionId = typeof s.parentSessionId === "number" ? s.parentSessionId : null;
        const parentName = parentSessionId === null
            ? null
            : (typeof s.parentName === "string" ? s.parentName : "_plurnk");
        const parentOrigin = parentSessionId === null
            ? null
            : (asSessionOrigin(s.parentOrigin) ?? "_plurnk");
        const countedGates = countSessionGates(s.workspaceId, s.id, gates);
        const reportedGates = typeof s.gates === "number" ? s.gates : 0;
        const title = typeof s.title === "string" && s.title.trim() !== "" ? s.title.trim() : undefined;
        const opening = typeof s.opening === "string" && s.opening.trim() !== "" ? compactSingleLine(s.opening, 140) : undefined;
        const persona = typeof s.persona === "string" ? s.persona : undefined;
        sessions.set(watchSessionKey(s.workspaceId, s.id), {
            workspaceId: s.workspaceId,
            workspaceName: wsName,
            projectRoot: projRoot,
            projectLabel: projLabel,
            id: s.id,
            name: s.name,
            parentSessionId,
            parentName,
            parentOrigin,
            kind: asSessionKind(s.kind) ?? (parentSessionId === null ? "root" : "work"),
            lifecycle: typeof s.lifecycle === "string" ? s.lifecycle : "idle",
            gates: Math.max(reportedGates, countedGates),
            archived: false,
            ...(opening !== undefined ? { opening } : {}),
            ...(title !== undefined ? { title } : {}),
            ...(persona !== undefined ? { persona } : {}),
            reply: parseWatchReply(s.reply),
        });
    }

    return {
        epoch: typeof data.epoch === "string" ? data.epoch : null,
        lastEventId: typeof data.latestId === "number" ? data.latestId : 0,
        hydrated: true,
        omitted: typeof data.omitted === "number" ? data.omitted : 0,
        nextWorkspaceOrder: order,
        workspaces,
        sessions,
        gates,
    };
}

/**
 * {§xr-watch-plane} Project active workspaces, sessions (always retaining active lifecycles
 * `running | queued | parked` and `gates > 0` past `limit`), and open gates.
 * @param {WatchState} state
 * @param {{ readonly limit?: number }} [options]
 */
export function projectActiveOverview(state, options = {}) {
    const workspaces = [...state.workspaces.values()]
        .filter((ws) => !ws.archived)
        .toSorted((a, b) => a.id - b.id);
    const activeWsIds = new Set(workspaces.map((ws) => ws.id));

    const ranked = [...state.sessions.values()]
        .filter((s) => !s.archived && activeWsIds.has(s.workspaceId))
        .toSorted((a, b) =>
            a.reply !== null && b.reply !== null
                ? b.reply.id - a.reply.id
                : a.reply !== null
                    ? -1
                    : b.reply !== null
                        ? 1
                        : b.id - a.id);

    const limit = options.limit;
    const sessions = limit === undefined
        ? ranked
        : ranked.filter((s, index) => index < limit || s.gates > 0 || isActiveLifecycle(s.lifecycle));
    const gates = [...state.gates.values()].filter((g) => activeWsIds.has(g.workspaceId));

    return {
        workspaces,
        sessions,
        gates,
        omitted: state.omitted + (ranked.length - sessions.length),
    };
}
