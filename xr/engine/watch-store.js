/**
 * {§xr-watch-plane} Pure, DOM-free, OTM-free homomorphic Watch Plane reducer and
 * level-vs-edge salience separator over `GET /notifications` envelopes.
 */

export const WATCH_STREAM_EVENTS = Object.freeze([
    "notifications/snapshot",
    "notifications/resync",
    "workspace/created",
    "workspace/renamed",
    "workspace/archived",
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
const asSessionKind = (value) => (value === "root" || value === "work" || value === "fork" ? value : null);

/** @param {unknown} value @returns {"model" | "_plurnk" | null} */
const asSessionOrigin = (value) => (value === "model" || value === "_plurnk" ? value : null);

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
function parseWatchReply(raw) {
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
function countSessionGates(workspaceId, sessionId, gates) {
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
function removeSessionGates(workspaceId, sessionIds, gates) {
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

/**
 * {§xr-watch-plane} Reduce one `DaemonNotificationEnvelope` into updated `WatchState` and edge `SalienceCue`s.
 * @param {WatchState} state
 * @param {unknown} raw
 * @returns {WatchReduceOutcome}
 */
export function reduceWatchEnvelope(state, raw) {
    if (!isRecord(raw) || typeof raw.event !== "string" || !isRecord(raw.data)) {
        return { state, changed: false, resyncRequired: false, cues: [] };
    }
    const { event, data } = raw;
    const notifId = typeof raw.id === "number" ? raw.id : state.lastEventId;
    const timestamp = typeof raw.timestamp === "number" ? raw.timestamp : 0;
    const wsId = typeof raw.workspaceId === "number" ? raw.workspaceId : null;

    if (event === "notifications/snapshot") {
        return {
            state: hydrateWatchState(data, wsId),
            changed: true,
            resyncRequired: false,
            cues: [],
        };
    }

    if (event === "notifications/resync") {
        return {
            state: {
                ...state,
                epoch: typeof data.epoch === "string" ? data.epoch : state.epoch,
                lastEventId: typeof data.latestId === "number" ? data.latestId : notifId,
            },
            changed: false,
            resyncRequired: true,
            cues: [],
        };
    }

    const nextLastId = Math.max(state.lastEventId, notifId);
    /** @param {boolean} [resyncRequired] @returns {WatchReduceOutcome} */
    const unchanged = (resyncRequired = false) => ({
        state: { ...state, lastEventId: nextLastId },
        changed: false,
        resyncRequired,
        cues: [],
    });

    switch (event) {
        case "workspace/created": {
            const id = typeof data.id === "number" ? data.id : wsId;
            const name = typeof data.name === "string" ? data.name : null;
            if (id === null || name === null) return unchanged();
            const prev = state.workspaces.get(id);
            const projRoot = typeof data.projectRoot === "string" ? data.projectRoot : null;
            const projLabel = typeof data.projectLabel === "string" ? data.projectLabel : projRoot;
            const workspaces = new Map(state.workspaces);
            workspaces.set(id, {
                id,
                name,
                projectRoot: projRoot,
                projectLabel: projLabel,
                archived: false,
                order: prev?.order ?? state.nextWorkspaceOrder,
            });
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    nextWorkspaceOrder: prev ? state.nextWorkspaceOrder : state.nextWorkspaceOrder + 1,
                    workspaces,
                },
                changed: true,
                resyncRequired: false,
                cues: [],
            };
        }

        case "workspace/renamed": {
            const id = typeof data.id === "number" ? data.id : wsId;
            const name = typeof data.name === "string" ? data.name : null;
            if (id === null || name === null) return unchanged();
            const prev = state.workspaces.get(id);
            const workspaces = new Map(state.workspaces);
            workspaces.set(id, {
                id,
                name,
                projectRoot: prev?.projectRoot ?? null,
                projectLabel: prev?.projectLabel ?? null,
                archived: prev?.archived ?? false,
                order: prev?.order ?? state.nextWorkspaceOrder,
            });
            const sessions = new Map(state.sessions);
            /** @type {Map<number, string>} */
            const sessionNamesById = new Map();
            for (const [key, sess] of sessions) {
                if (sess.workspaceId === id) {
                    sessionNamesById.set(sess.id, sess.name);
                    if (sess.workspaceName !== name) {
                        sessions.set(key, { ...sess, workspaceName: name });
                    }
                }
            }
            const gates = new Map(state.gates);
            for (const [gKey, gate] of gates) {
                if (gate.workspaceId === id) {
                    const sessName = sessionNamesById.get(gate.sessionId)
                        ?? gate.address.slice(gate.address.indexOf("#") + 1);
                    gates.set(gKey, { ...gate, address: formatSessionAddress(name, sessName) });
                }
            }
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    nextWorkspaceOrder: prev ? state.nextWorkspaceOrder : state.nextWorkspaceOrder + 1,
                    workspaces,
                    sessions,
                    gates,
                },
                changed: true,
                resyncRequired: false,
                cues: [],
            };
        }

        case "workspace/archived": {
            const id = typeof data.id === "number" ? data.id : wsId;
            if (id === null) return unchanged();
            const isArchived = data.archivedAt !== null && data.archivedAt !== undefined;
            const prev = state.workspaces.get(id);
            const workspaces = new Map(state.workspaces);
            if (prev) workspaces.set(id, { ...prev, archived: isArchived });

            let sessions = state.sessions;
            let gates = state.gates;
            if (isArchived) {
                const nextSessions = new Map(state.sessions);
                /** @type {Set<number>} */
                const removedIds = new Set();
                for (const [key, sess] of state.sessions) {
                    if (sess.workspaceId === id) {
                        nextSessions.delete(key);
                        removedIds.add(sess.id);
                    }
                }
                sessions = nextSessions;
                if (removedIds.size > 0) {
                    gates = removeSessionGates(id, removedIds, gates).nextGates;
                }
            }
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    workspaces,
                    sessions,
                    gates,
                },
                changed: Boolean(prev) || sessions !== state.sessions,
                resyncRequired: false,
                cues: [],
            };
        }

        case "session/created": {
            const targetWsId = typeof data.workspaceId === "number" ? data.workspaceId : wsId;
            const id = typeof data.id === "number" ? data.id : (typeof raw.sessionId === "number" ? raw.sessionId : null);
            const sessName = typeof data.name === "string" ? data.name : null;
            if (targetWsId === null || id === null || sessName === null) {
                return { state: { ...state, lastEventId: nextLastId }, changed: false, resyncRequired: false, cues: [] };
            }
            const prevWs = state.workspaces.get(targetWsId);
            const wsName = typeof data.workspaceName === "string" ? data.workspaceName : (prevWs?.name ?? String(targetWsId));
            const projRoot = typeof data.projectRoot === "string"
                ? data.projectRoot
                : data.projectRoot === null
                    ? null
                    : (prevWs?.projectRoot ?? null);
            const projLabel = typeof data.projectLabel === "string"
                ? data.projectLabel
                : data.projectLabel === null
                    ? null
                    : (prevWs?.projectLabel ?? projRoot);
            const workspaces = new Map(state.workspaces);
            workspaces.set(targetWsId, {
                id: targetWsId,
                name: wsName,
                projectRoot: projRoot,
                projectLabel: projLabel,
                archived: false,
                order: prevWs?.order ?? state.nextWorkspaceOrder,
            });
            const nextOrder = prevWs ? state.nextWorkspaceOrder : state.nextWorkspaceOrder + 1;
            if (data.origin !== "model") {
                return {
                    state: {
                        ...state,
                        lastEventId: nextLastId,
                        nextWorkspaceOrder: nextOrder,
                        workspaces,
                    },
                    changed: !prevWs,
                    resyncRequired: false,
                    cues: [],
                };
            }
            const key = watchSessionKey(targetWsId, id);
            const prevSess = state.sessions.get(key);
            const parentSessionId = typeof data.parentSessionId === "number" ? data.parentSessionId : null;
            const parentEntry = parentSessionId !== null
                ? state.sessions.get(watchSessionKey(targetWsId, parentSessionId))
                : undefined;
            const parentName = parentSessionId === null
                ? null
                : (parentEntry?.name ?? prevSess?.parentName ?? "_plurnk");
            const parentOrigin = parentSessionId === null
                ? null
                : (parentEntry !== undefined ? "model" : (prevSess?.parentOrigin ?? "_plurnk"));
            const kind = asSessionKind(data.kind) ?? (parentSessionId === null ? "root" : "work");
            const gatesCount = countSessionGates(targetWsId, id, state.gates);
            const inheritedOpening = prevSess?.opening ?? (kind === "fork" ? parentEntry?.opening : undefined);
            const persona = typeof data.persona === "string"
                ? data.persona
                : prevSess?.persona;
            const sessions = new Map(state.sessions);
            sessions.set(key, {
                workspaceId: targetWsId,
                workspaceName: wsName,
                projectRoot: projRoot,
                projectLabel: projLabel,
                id,
                name: sessName,
                parentSessionId,
                parentName,
                parentOrigin,
                kind,
                lifecycle: prevSess?.lifecycle && prevSess.lifecycle !== "idle"
                    ? prevSess.lifecycle
                    : (typeof data.lifecycle === "string" ? data.lifecycle : "idle"),
                gates: gatesCount,
                archived: false,
                ...(inheritedOpening !== undefined ? { opening: inheritedOpening } : {}),
                ...(prevSess?.title !== undefined ? { title: prevSess.title } : {}),
                ...(persona !== undefined ? { persona } : {}),
                reply: prevSess?.reply ?? null,
            });
            for (const [childKey, child] of sessions) {
                if (child.workspaceId === targetWsId && child.parentSessionId === id) {
                    if (child.parentName !== sessName || child.parentOrigin !== "model") {
                        sessions.set(childKey, { ...child, parentName: sessName, parentOrigin: "model" });
                    }
                }
            }
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    nextWorkspaceOrder: nextOrder,
                    workspaces,
                    sessions,
                },
                changed: true,
                resyncRequired: false,
                cues: [],
            };
        }

        case "session/archived":
        case "session/deleted": {
            if (wsId === null) return unchanged();
            if (event === "session/archived" && (data.archivedAt === null || data.archivedAt === undefined)) {
                return unchanged();
            }
            const rawIds = Array.isArray(data.sessionIds) ? data.sessionIds : [];
            /** @type {Set<number>} */
            const removedIds = new Set();
            for (const sid of rawIds) {
                if (typeof sid === "number") removedIds.add(sid);
            }
            const sessions = new Map(state.sessions);
            let changed = false;
            for (const sid of removedIds) {
                if (sessions.delete(watchSessionKey(wsId, sid))) changed = true;
            }
            const cleaned = removeSessionGates(wsId, removedIds, state.gates);
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    sessions,
                    gates: cleaned.nextGates,
                },
                changed: changed || cleaned.removedAny,
                resyncRequired: false,
                cues: [],
            };
        }

        case "session/titled": {
            if (wsId === null || typeof data.id !== "number" || typeof data.title !== "string") {
                return unchanged();
            }
            const key = watchSessionKey(wsId, data.id);
            const cur = state.sessions.get(key);
            if (!cur) return unchanged(state.omitted > 0);
            const nextTitle = data.title.trim();
            if ((cur.title ?? "") === nextTitle) return unchanged();
            const sessions = new Map(state.sessions);
            sessions.set(key, { ...cur, title: nextTitle });
            return {
                state: { ...state, lastEventId: nextLastId, sessions },
                changed: true,
                resyncRequired: false,
                cues: [],
            };
        }

        case "session/policy": {
            if (wsId === null || typeof data.sessionId !== "number" || !("persona" in data)) {
                return unchanged();
            }
            const key = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(key);
            if (!cur) return unchanged(state.omitted > 0);
            const nextPersona = typeof data.persona === "string" ? data.persona : undefined;
            if ((cur.persona ?? undefined) === nextPersona) return unchanged();
            const sessions = new Map(state.sessions);
            const { persona: _prev, ...rest } = cur;
            sessions.set(key, nextPersona !== undefined ? { ...rest, persona: nextPersona } : rest);
            return {
                state: { ...state, lastEventId: nextLastId, sessions },
                changed: true,
                resyncRequired: false,
                cues: [],
            };
        }

        case "session/replied": {
            if (wsId === null || typeof data.sessionId !== "number") return unchanged();
            const reply = parseWatchReply(data.reply);
            if (reply === null) return unchanged();
            const key = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(key);
            if (!cur) return unchanged(state.omitted > 0);
            if (cur.reply !== null && cur.reply.id >= reply.id) return unchanged();
            const sessions = new Map(state.sessions);
            sessions.set(key, { ...cur, reply });
            const address = formatSessionAddress(cur.workspaceName, cur.name);
            /** @type {SalienceCue[]} */
            const cues = reply.excerpt
                ? [{
                    kind: "replied",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: cur.id,
                    address,
                    completion: reply.completion ?? 200,
                    excerpt: reply.excerpt,
                }]
                : [];
            return {
                state: { ...state, lastEventId: nextLastId, sessions },
                changed: true,
                resyncRequired: false,
                cues,
            };
        }

        case "loop/started":
        case "loop/parked": {
            if (wsId === null || typeof data.sessionId !== "number") return unchanged();
            const key = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(key);
            const incomingOpening = event === "loop/started" && typeof data.opening === "string" && data.opening.trim() !== ""
                ? compactSingleLine(data.opening, 140)
                : undefined;

            const snap = event === "loop/started" && isRecord(data.session) ? data.session : null;
            if (snap !== null && typeof snap.id === "number" && typeof snap.name === "string") {
                const snapId = snap.id;
                const snapName = snap.name;
                const ws = state.workspaces.get(wsId);
                const wsName = ws?.name ?? cur?.workspaceName ?? String(wsId);
                const projRoot = ws?.projectRoot ?? cur?.projectRoot ?? null;
                const projLabel = ws?.projectLabel ?? cur?.projectLabel ?? projRoot;
                const parentSessionId = typeof snap.parentSessionId === "number" ? snap.parentSessionId : null;
                const parentName = parentSessionId === null
                    ? null
                    : (typeof snap.parentName === "string" ? snap.parentName : "_plurnk");
                const parentOrigin = parentSessionId === null
                    ? null
                    : (asSessionOrigin(snap.parentOrigin) ?? "_plurnk");
                const snapGates = typeof snap.gates === "number" ? snap.gates : 0;
                const gates = Math.max(snapGates, countSessionGates(wsId, snapId, state.gates));
                const snapOpening = typeof snap.opening === "string" && snap.opening.trim() !== ""
                    ? compactSingleLine(snap.opening, 140)
                    : undefined;
                const nextOpening = cur?.opening ?? snapOpening ?? incomingOpening;
                const parsedSnapReply = parseWatchReply(snap.reply);
                const nextReply = cur?.reply !== null && cur?.reply !== undefined
                    && (parsedSnapReply === null || cur.reply.id > parsedSnapReply.id)
                    ? cur.reply
                    : parsedSnapReply;
                const nextTitle = typeof snap.title === "string" && snap.title.trim() !== ""
                    ? snap.title.trim()
                    : cur?.title;
                const nextPersona = typeof snap.persona === "string" && snap.persona !== ""
                    ? snap.persona
                    : snap.persona === null
                        ? undefined
                        : cur?.persona;
                const sessions = new Map(state.sessions);
                sessions.set(key, {
                    workspaceId: wsId,
                    workspaceName: wsName,
                    projectRoot: projRoot,
                    projectLabel: projLabel,
                    id: snapId,
                    name: snapName,
                    parentSessionId,
                    parentName,
                    parentOrigin,
                    kind: asSessionKind(snap.kind) ?? (parentSessionId === null ? "root" : "work"),
                    lifecycle: "running",
                    gates,
                    archived: false,
                    ...(nextOpening !== undefined ? { opening: nextOpening } : {}),
                    ...(nextTitle !== undefined ? { title: nextTitle } : {}),
                    ...(nextPersona !== undefined ? { persona: nextPersona } : {}),
                    reply: nextReply,
                });
                const nextOmitted = !cur && state.omitted > 0 ? state.omitted - 1 : state.omitted;
                const address = formatSessionAddress(wsName, snapName);
                return {
                    state: {
                        ...state,
                        lastEventId: nextLastId,
                        omitted: nextOmitted,
                        sessions,
                    },
                    changed: true,
                    resyncRequired: false,
                    cues: [{
                        kind: "activity",
                        timestamp,
                        workspaceId: wsId,
                        sessionId: snapId,
                        address,
                        source: "loop/started",
                        ...(incomingOpening !== undefined ? { detail: incomingOpening } : {}),
                    }],
                };
            }

            if (!cur) return unchanged(state.omitted > 0);
            const lifecycle = event === "loop/parked" ? "parked" : "running";
            const nextOpening = cur.opening ?? incomingOpening;
            const sessions = new Map(state.sessions);
            const changed = cur.lifecycle !== lifecycle || cur.opening !== nextOpening;
            if (changed) {
                sessions.set(key, {
                    ...cur,
                    lifecycle,
                    ...(nextOpening !== undefined ? { opening: nextOpening } : {}),
                });
            }
            const address = formatSessionAddress(cur.workspaceName, cur.name);
            /** @type {SalienceCue[]} */
            const cues = event === "loop/started"
                ? [{
                    kind: "activity",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: cur.id,
                    address,
                    source: "loop/started",
                    ...(incomingOpening !== undefined ? { detail: incomingOpening } : {}),
                }]
                : [{
                    kind: "terminated",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: cur.id,
                    address,
                    status: 202,
                    lifecycle: "parked",
                }];
            return {
                state: { ...state, lastEventId: nextLastId, ...(changed ? { sessions } : {}) },
                changed,
                resyncRequired: false,
                cues,
            };
        }

        case "loop/proposal": {
            if (wsId === null || typeof data.sessionId !== "number" || typeof data.logEntryId !== "number") {
                return unchanged();
            }
            if (!isRecord(data.disposition) || data.disposition.decision !== "review") return unchanged();
            const sKey = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(sKey);
            if (!cur && state.omitted > 0) return unchanged(true);
            const wsName = cur?.workspaceName ?? state.workspaces.get(wsId)?.name ?? String(wsId);
            const sessName = typeof data.session === "string" && data.session !== ""
                ? data.session
                : (cur?.name ?? `session-${data.sessionId}`);
            const address = formatSessionAddress(wsName, sessName);
            const summary = summarizeProposalGate(data);
            const gKey = watchGateKey("proposal", wsId, data.logEntryId);
            const alreadyOpen = state.gates.has(gKey);
            const gates = new Map(state.gates);
            gates.set(gKey, {
                key: gKey,
                kind: "proposal",
                workspaceId: wsId,
                sessionId: data.sessionId,
                itemId: data.logEntryId,
                address,
                summary,
                ...(typeof data.op === "string" ? { op: data.op } : {}),
                ...(typeof data.expiresAt === "string" ? { expiresAt: data.expiresAt } : {}),
            });
            const sessions = new Map(state.sessions);
            if (cur) {
                sessions.set(sKey, {
                    ...cur,
                    lifecycle: "running",
                    gates: countSessionGates(wsId, cur.id, gates),
                });
            }
            /** @type {SalienceCue[]} */
            const cues = alreadyOpen
                ? []
                : [{
                    kind: "gate-opened",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: data.sessionId,
                    address,
                    gateKey: gKey,
                    gateKind: "proposal",
                    summary,
                }];
            return {
                state: { ...state, lastEventId: nextLastId, gates, sessions },
                changed: true,
                resyncRequired: false,
                cues,
            };
        }

        case "loop/interaction": {
            if (wsId === null || typeof data.sessionId !== "number" || typeof data.interactionId !== "number") {
                return unchanged();
            }
            const sKey = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(sKey);
            if (!cur && state.omitted > 0) return unchanged(true);
            const wsName = cur?.workspaceName ?? state.workspaces.get(wsId)?.name ?? String(wsId);
            const sessName = cur?.name ?? `session-${data.sessionId}`;
            const address = formatSessionAddress(wsName, sessName);
            const summary = summarizeInteractionGate(data);
            const gKey = watchGateKey("interaction", wsId, data.interactionId);
            const alreadyOpen = state.gates.has(gKey);
            const gates = new Map(state.gates);
            gates.set(gKey, {
                key: gKey,
                kind: "interaction",
                workspaceId: wsId,
                sessionId: data.sessionId,
                itemId: data.interactionId,
                address,
                summary,
            });
            const sessions = new Map(state.sessions);
            if (cur) {
                sessions.set(sKey, {
                    ...cur,
                    lifecycle: "running",
                    gates: countSessionGates(wsId, cur.id, gates),
                });
            }
            /** @type {SalienceCue[]} */
            const cues = alreadyOpen
                ? []
                : [{
                    kind: "gate-opened",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: data.sessionId,
                    address,
                    gateKey: gKey,
                    gateKind: "interaction",
                    summary,
                }];
            return {
                state: { ...state, lastEventId: nextLastId, gates, sessions },
                changed: true,
                resyncRequired: false,
                cues,
            };
        }

        case "loop/gate-settled": {
            if (wsId === null || typeof data.sessionId !== "number") return unchanged();
            /** @type {"proposal" | "interaction" | null} */
            const gateKind = data.kind === "proposal" ? "proposal" : data.kind === "interaction" ? "interaction" : null;
            const itemId = gateKind === "proposal"
                ? (typeof data.logEntryId === "number" ? data.logEntryId : null)
                : gateKind === "interaction"
                    ? (typeof data.interactionId === "number" ? data.interactionId : null)
                    : null;
            if (gateKind === null || itemId === null) return unchanged();
            const gKey = watchGateKey(gateKind, wsId, itemId);
            const prevGate = state.gates.get(gKey);
            if (!prevGate) return unchanged();
            const gates = new Map(state.gates);
            gates.delete(gKey);
            const sKey = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(sKey);
            let sessions = state.sessions;
            if (cur) {
                const nextCount = countSessionGates(wsId, cur.id, gates);
                if (cur.gates !== nextCount) {
                    const nextSessions = new Map(state.sessions);
                    nextSessions.set(sKey, { ...cur, gates: nextCount });
                    sessions = nextSessions;
                }
            }
            const resolution = gateKind === "proposal"
                ? (typeof data.decision === "string" ? data.decision : "settled")
                : (typeof data.action === "string" ? data.action : "settled");
            return {
                state: { ...state, lastEventId: nextLastId, gates, sessions },
                changed: true,
                resyncRequired: false,
                cues: [{
                    kind: "gate-settled",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: data.sessionId,
                    address: prevGate.address,
                    gateKey: gKey,
                    gateKind,
                    resolution,
                }],
            };
        }

        case "loop/terminated": {
            if (wsId === null || typeof data.sessionId !== "number") return unchanged();
            const sKey = watchSessionKey(wsId, data.sessionId);
            const cur = state.sessions.get(sKey);
            if (!cur) return unchanged(state.omitted > 0);
            const status = isRecord(data.result) && typeof data.result.status === "number" ? data.result.status : 200;
            const lifecycle = lifecycleOfLoopStatus(status);
            const cleaned = removeSessionGates(wsId, new Set([cur.id]), state.gates);
            let sessions = state.sessions;
            let changed = cleaned.removedAny;
            if (cur.lifecycle !== lifecycle || cur.gates !== 0) {
                const nextSessions = new Map(state.sessions);
                nextSessions.set(sKey, { ...cur, lifecycle, gates: 0 });
                sessions = nextSessions;
                changed = true;
            }
            const address = formatSessionAddress(cur.workspaceName, cur.name);
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    gates: cleaned.nextGates,
                    sessions,
                },
                changed,
                resyncRequired: false,
                cues: [{
                    kind: "terminated",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: cur.id,
                    address,
                    status,
                    lifecycle,
                }],
            };
        }

        case "stream/concluded": {
            if (wsId === null || typeof data.sessionId !== "number") return unchanged();
            const cur = state.sessions.get(watchSessionKey(wsId, data.sessionId));
            if (!cur) return unchanged();
            const summary = typeof data.summary === "string" && data.summary.trim() !== ""
                ? compactSingleLine(data.summary)
                : undefined;
            return {
                state: { ...state, lastEventId: nextLastId },
                changed: false,
                resyncRequired: false,
                cues: [{
                    kind: "activity",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: cur.id,
                    address: formatSessionAddress(cur.workspaceName, cur.name),
                    source: "stream/concluded",
                    ...(summary !== undefined ? { detail: summary } : {}),
                }],
            };
        }

        case "notice/event": {
            const notice = isRecord(data.notice) ? data.notice : null;
            const message = notice && typeof notice.message === "string" ? compactSingleLine(notice.message) : "";
            if (message === "") return unchanged();
            const level = notice && typeof notice.level === "string" ? notice.level : "info";
            const sessId = typeof data.sessionId === "number" ? data.sessionId : null;
            const cur = wsId !== null && sessId !== null
                ? state.sessions.get(watchSessionKey(wsId, sessId))
                : undefined;
            const ws = wsId !== null ? state.workspaces.get(wsId) : undefined;
            const address = cur
                ? formatSessionAddress(cur.workspaceName, cur.name)
                : ws
                    ? ws.name
                    : null;
            return {
                state: { ...state, lastEventId: nextLastId },
                changed: false,
                resyncRequired: false,
                cues: [{
                    kind: "notice",
                    timestamp,
                    workspaceId: wsId,
                    sessionId: sessId,
                    address,
                    level,
                    message,
                }],
            };
        }

        default:
            return unchanged();
    }
}
