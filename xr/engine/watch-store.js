/**
 * {§xr-watch-plane} Pure, DOM-free, OTM-free homomorphic Watch Plane reducer and
 * level-vs-edge salience separator over `GET /notifications` envelopes.
 */

import {
    asSessionKind,
    asSessionOrigin,
    compactSingleLine,
    countSessionGates,
    createWatchState,
    formatSessionAddress,
    hydrateWatchState,
    isActiveLifecycle,
    isRecord,
    lifecycleOfLoopStatus,
    parseWatchReply,
    projectActiveOverview,
    removeSessionGates,
    summarizeInteractionGate,
    summarizeProposalGate,
    WATCH_STREAM_EVENTS,
    watchGateKey,
    watchSessionKey,
} from "./watch-records.js";

export {
    compactSingleLine,
    createWatchState,
    formatSessionAddress,
    hydrateWatchState,
    isActiveLifecycle,
    isRecord,
    lifecycleOfLoopStatus,
    projectActiveOverview,
    summarizeInteractionGate,
    summarizeProposalGate,
    WATCH_STREAM_EVENTS,
    watchGateKey,
    watchSessionKey,
};

/** @typedef {import("./watch-records.js").WatchReply} WatchReply */
/** @typedef {import("./watch-records.js").WatchWorkspace} WatchWorkspace */
/** @typedef {import("./watch-records.js").WatchSession} WatchSession */
/** @typedef {import("./watch-records.js").WatchGate} WatchGate */
/** @typedef {import("./watch-records.js").WatchState} WatchState */
/** @typedef {import("./watch-records.js").SalienceCue} SalienceCue */
/** @typedef {import("./watch-records.js").WatchReduceOutcome} WatchReduceOutcome */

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

        case "workspace/deleted": {
            const id = typeof data.id === "number" ? data.id : wsId;
            if (id === null) return unchanged();
            const existed = state.workspaces.has(id);
            const workspaces = new Map(state.workspaces);
            workspaces.delete(id);

            const nextSessions = new Map(state.sessions);
            /** @type {Set<number>} */
            const removedIds = new Set();
            for (const [key, sess] of state.sessions) {
                if (sess.workspaceId === id) {
                    nextSessions.delete(key);
                    removedIds.add(sess.id);
                }
            }
            const sessions = removedIds.size > 0 ? nextSessions : state.sessions;
            const gates = removedIds.size > 0
                ? removeSessionGates(id, removedIds, state.gates).nextGates
                : state.gates;
            return {
                state: {
                    ...state,
                    lastEventId: nextLastId,
                    workspaces,
                    sessions,
                    gates,
                },
                changed: existed || sessions !== state.sessions,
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
