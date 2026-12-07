/**
 * {§xr-spatial-topology} Input-agnostic cylindrical constellation layout, 1:1 WebXR/WebAudio
 * right-handed `local-floor` coordinate projection (`Orb (x, y, z) === PannerNode (x, y, z)`),
 * `on | passive | off` visibility resolver, and pinned-gate / TTL-outcome Pop-Up callout queue.
 */

import { SEMANTIC_PALETTE, workspacePaletteFor } from "./palette.js";
import { formatSessionAddress, isActiveLifecycle, isRecord, watchSessionKey } from "./watch-store.js";

/** @typedef {"on" | "passive" | "off"} VisibilityMode */

/**
 * @typedef {{
 *   readonly x: number,
 *   readonly y: number,
 *   readonly z: number,
 * }} Vec3
 */

/**
 * @typedef {{
 *   readonly azimuthRad: number,
 *   readonly elevationM: number,
 *   readonly radiusM: number,
 * }} CylindricalAnchor
 */

/**
 * @typedef {{
 *   readonly dAzimuthRad: number,
 *   readonly dElevationM: number,
 *   readonly dRadiusM: number,
 * }} CylindricalOffset
 */

/**
 * @typedef {{
 *   readonly id: string,
 *   readonly kind: "workspace" | "session" | "satellite",
 *   readonly workspaceId: number,
 *   readonly workspaceName: string,
 *   readonly sessionId: number | null,
 *   readonly address: string,
 *   readonly label: string,
 *   readonly tetherTo: string | null,
 *   readonly swatch: import("./palette.js").PaletteSwatch,
 *   readonly lifecycle: string,
 *   readonly gates: number,
 *   readonly azimuthRad: number,
 *   readonly elevationM: number,
 *   readonly radiusM: number,
 *   readonly position: Vec3,
 *   readonly targetOpacity: number,
 *   readonly pulseStrength: number,
 * }} ConstellationNode
 */

/**
 * @typedef {{
 *   readonly id: string,
 *   readonly pinned: boolean,
 *   readonly tone: "gate" | "reply" | "completed" | "failed" | "notice",
 *   readonly anchorNodeId: string | null,
 *   readonly address: string,
 *   readonly text: string,
 *   readonly swatch: import("./palette.js").PaletteSwatch,
 *   readonly position: Vec3,
 *   readonly createdAtMs: number | null,
 *   readonly expiresAtMs: number | null,
 * }} SpatialCallout
 */

/**
 * @typedef {{
 *   readonly visibilityMode: VisibilityMode,
 *   readonly nodes: readonly ConstellationNode[],
 *   readonly callouts: readonly SpatialCallout[],
 *   readonly counts: {
 *     readonly workspaces: number,
 *     readonly activeSessions: number,
 *     readonly openGates: number,
 *   },
 * }} PeripheralWorldFrame
 */

const DEG_TO_RAD = Math.PI / 180;
export const DEFAULT_HUB_ELEVATION_M = 1.35;
const DEFAULT_HUB_RADIUS_M = 1.85;
const RESTING_OPACITY = 0.28;
const MAX_TRANSIENT_CALLOUTS = 4;

// Alternating left/right peripheral wing slots (degrees), keeping the ±28° front 2D-window corridor clear.
const WING_SLOT_DEGREES = Object.freeze([
    -38, 38,
    -58, 58,
    -78, 78,
    -98, 98,
    -116, 116,
    -134, 134,
]);

/** @param {number} n */
const round4 = (n) => Math.round(n * 10_000) / 10_000;

/**
 * {§xr-spatial-topology} Convert listener-relative cylindrical `(azimuthRad, elevationM, radiusM)`
 * into right-handed WebXR / Web Audio `local-floor` Cartesian meters (`-Z` forward, `+X` right, `+Y` up).
 * @param {number} azimuthRad
 * @param {number} elevationM
 * @param {number} radiusM
 * @returns {Vec3}
 */
export function cylindricalToCartesian(azimuthRad, elevationM, radiusM) {
    return Object.freeze({
        x: round4(radiusM * Math.sin(azimuthRad)),
        y: round4(elevationM),
        z: round4(-radiusM * Math.cos(azimuthRad)),
    });
}

/**
 * Detect untouched starter root sessions (`session1` idle with zero prompts, replies, titles, gates, or children)
 * so empty draft tabs do not clutter peripheral space.
 * @param {import("./watch-store.js").WatchSession} session
 * @param {boolean} hasChildren
 */
export function isUntouchedDraftSession(session, hasChildren) {
    return session.parentSessionId === null
        && session.kind === "root"
        && session.lifecycle === "idle"
        && session.reply === null
        && session.opening === undefined
        && session.title === undefined
        && session.gates === 0
        && !hasChildren;
}

/**
 * Deterministic default offset for the `index`-th root session around its workspace hub.
 * @param {number} index
 * @returns {CylindricalOffset}
 */
function defaultRootSessionOffset(index) {
    const ringStep = Math.floor(index / 2) + 1;
    const sign = index % 2 === 0 ? 1 : -1;
    return {
        dAzimuthRad: sign * ringStep * 5.5 * DEG_TO_RAD,
        dElevationM: (index % 3 === 0 ? 0.14 : index % 3 === 1 ? -0.13 : 0.22),
        dRadiusM: -0.06,
    };
}

/**
 * Deterministic default tight orbit offset for the `index`-th `work`/`fork` child around its parent session.
 * @param {number} index
 * @returns {CylindricalOffset}
 */
function defaultSatelliteOffset(index) {
    const angle = (index * 2.399963229728653); // golden-angle spread around parent
    return {
        dAzimuthRad: Math.cos(angle) * 3.2 * DEG_TO_RAD,
        dElevationM: Math.sin(angle) * 0.11,
        dRadiusM: -0.05,
    };
}

/**
 * {§xr-spatial-topology} Create an input-agnostic peripheral constellation and callout controller.
 * @param {{
 *   readonly calloutMs?: number,
 *   readonly activityHoldMs?: number,
 *   readonly initialVisibility?: VisibilityMode,
 * }} [options]
 */
export function createPeripheralTopology({
    calloutMs = 8000,
    activityHoldMs = 4000,
    initialVisibility = "on",
} = {}) {
    /** @type {VisibilityMode} */
    let visibilityMode = initialVisibility;
    /** @type {Map<string, number>} */
    const assignedWorkspaceSlots = new Map();
    let nextWingSlot = 0;

    /** @type {Map<string, CylindricalAnchor>} */
    const workspaceOverrides = new Map();
    /** @type {Map<string, CylindricalOffset>} */
    const sessionOverrides = new Map();

    /** @type {Map<string, number>} */
    const lastPulseAtBySessionKey = new Map();
    /** @type {Array<{ id: string, tone: "reply" | "completed" | "failed" | "notice", workspaceId: number | null, sessionKey: string | null, address: string, text: string, createdAtMs: number, expiresAtMs: number }>} */
    const transientCallouts = [];
    let nextCalloutSeq = 1;

    /** @param {string} workspaceName */
    function defaultWorkspaceAnchor(workspaceName) {
        let slot = assignedWorkspaceSlots.get(workspaceName);
        if (slot === undefined) {
            slot = nextWingSlot++;
            assignedWorkspaceSlots.set(workspaceName, slot);
        }
        const baseDeg = WING_SLOT_DEGREES[slot % WING_SLOT_DEGREES.length];
        const tier = Math.floor(slot / WING_SLOT_DEGREES.length);
        return {
            azimuthRad: baseDeg * DEG_TO_RAD,
            elevationM: DEFAULT_HUB_ELEVATION_M + tier * 0.28,
            radiusM: DEFAULT_HUB_RADIUS_M,
        };
    }

    /**
     * Ingest edge `SalienceCue`s from `reduceWatchEnvelope` to record pulse timestamps and transient callouts.
     * @param {readonly import("./watch-store.js").SalienceCue[]} cues
     * @param {number} nowMs
     */
    function ingestCues(cues, nowMs) {
        for (const cue of cues) {
            if (cue.workspaceId !== null && cue.sessionId !== null) {
                lastPulseAtBySessionKey.set(watchSessionKey(cue.workspaceId, cue.sessionId), nowMs);
            }

            if (cue.kind === "replied") {
                enqueueTransient({
                    tone: "reply",
                    workspaceId: cue.workspaceId,
                    sessionKey: watchSessionKey(cue.workspaceId, cue.sessionId),
                    address: cue.address,
                    text: cue.excerpt,
                    nowMs,
                });
            } else if (cue.kind === "terminated" && cue.status !== 202 && cue.status !== 499) {
                enqueueTransient({
                    tone: cue.status >= 400 ? "failed" : "completed",
                    workspaceId: cue.workspaceId,
                    sessionKey: watchSessionKey(cue.workspaceId, cue.sessionId),
                    address: cue.address,
                    text: cue.status >= 400 ? `failed (${cue.status})` : "completed",
                    nowMs,
                });
            } else if (cue.kind === "notice" && (cue.level === "warning" || cue.level === "error")) {
                enqueueTransient({
                    tone: "notice",
                    workspaceId: cue.workspaceId,
                    sessionKey: cue.workspaceId !== null && cue.sessionId !== null
                        ? watchSessionKey(cue.workspaceId, cue.sessionId)
                        : null,
                    address: cue.address ?? "plurnk",
                    text: cue.message,
                    nowMs,
                });
            }
        }
    }

    /**
     * @param {{
     *   readonly tone: "reply" | "completed" | "failed" | "notice",
     *   readonly workspaceId: number | null,
     *   readonly sessionKey: string | null,
     *   readonly address: string,
     *   readonly text: string,
     *   readonly nowMs: number,
     * }} item
     */
    function enqueueTransient({ tone, workspaceId, sessionKey, address, text, nowMs }) {
        while (transientCallouts.length >= MAX_TRANSIENT_CALLOUTS) {
            transientCallouts.shift();
        }
        transientCallouts.push({
            id: `transient:${nextCalloutSeq++}`,
            tone,
            workspaceId,
            sessionKey,
            address,
            text,
            createdAtMs: nowMs,
            expiresAtMs: nowMs + calloutMs,
        });
    }

    /**
     * Project current `WatchState` at `nowMs` into a complete `PeripheralWorldFrame`.
     * @param {import("./watch-store.js").WatchState} state
     * @param {number} nowMs
     * @returns {PeripheralWorldFrame}
     */
    function project(state, nowMs) {
        for (let i = transientCallouts.length - 1; i >= 0; i -= 1) {
            if (transientCallouts[i].expiresAtMs <= nowMs) {
                transientCallouts.splice(i, 1);
            }
        }

        const activeWorkspaces = [...state.workspaces.values()]
            .filter((ws) => !ws.archived)
            .toSorted((a, b) => a.order - b.order || a.id - b.id);
        const activeWsIds = new Set(activeWorkspaces.map((ws) => ws.id));

        /** @type {Set<string>} */
        const parentKeysWithChildren = new Set();
        for (const s of state.sessions.values()) {
            if (!s.archived && activeWsIds.has(s.workspaceId) && s.parentSessionId !== null) {
                parentKeysWithChildren.add(watchSessionKey(s.workspaceId, s.parentSessionId));
            }
        }

        /** @type {Map<number, import("./watch-store.js").WatchSession[]>} */
        const visibleSessionsByWorkspace = new Map();
        let activeSessionsCount = 0;
        for (const s of state.sessions.values()) {
            if (s.archived || !activeWsIds.has(s.workspaceId)) continue;
            const sKey = watchSessionKey(s.workspaceId, s.id);
            if (isUntouchedDraftSession(s, parentKeysWithChildren.has(sKey))) continue;
            if (isActiveLifecycle(s.lifecycle) || s.gates > 0) activeSessionsCount += 1;
            const bucket = visibleSessionsByWorkspace.get(s.workspaceId) ?? [];
            bucket.push(s);
            visibleSessionsByWorkspace.set(s.workspaceId, bucket);
        }

        /** @type {ConstellationNode[]} */
        const nodes = [];
        /** @type {Map<string, ConstellationNode>} */
        const sessionNodesByKey = new Map();
        /** @type {Map<number, ConstellationNode>} */
        const workspaceNodesById = new Map();

        for (const ws of activeWorkspaces) {
            const swatch = workspacePaletteFor(ws.id);
            const anchor = workspaceOverrides.get(ws.name) ?? defaultWorkspaceAnchor(ws.name);
            const wsNodeId = `workspace:${ws.id}`;
            const wsSessions = (visibleSessionsByWorkspace.get(ws.id) ?? [])
                .toSorted((a, b) => a.id - b.id);

            let wsGates = 0;
            let wsRunning = false;
            let wsPulse = 0;
            for (const s of wsSessions) {
                wsGates += s.gates;
                if (isActiveLifecycle(s.lifecycle)) wsRunning = true;
                const pulsedAt = lastPulseAtBySessionKey.get(watchSessionKey(ws.id, s.id));
                if (pulsedAt !== undefined && nowMs - pulsedAt < activityHoldMs) {
                    wsPulse = Math.max(wsPulse, 1 - (nowMs - pulsedAt) / activityHoldMs);
                }
            }

            const wsHot = wsGates > 0 || wsRunning || wsPulse > 0;
            const wsOpacity = visibilityMode === "off"
                ? 0
                : visibilityMode === "passive"
                    ? (wsHot ? 1 : 0)
                    : (wsHot ? 1 : RESTING_OPACITY);

            const wsNode = Object.freeze({
                id: wsNodeId,
                kind: /** @type {const} */ ("workspace"),
                workspaceId: ws.id,
                workspaceName: ws.name,
                sessionId: null,
                address: ws.name,
                label: ws.name,
                tetherTo: null,
                swatch,
                lifecycle: wsRunning ? "running" : "idle",
                gates: wsGates,
                azimuthRad: anchor.azimuthRad,
                elevationM: anchor.elevationM,
                radiusM: anchor.radiusM,
                position: cylindricalToCartesian(anchor.azimuthRad, anchor.elevationM, anchor.radiusM),
                targetOpacity: wsOpacity,
                pulseStrength: round4(wsPulse),
            });
            nodes.push(wsNode);
            workspaceNodesById.set(ws.id, wsNode);

            const roots = wsSessions.filter((s) =>
                s.parentSessionId === null || !wsSessions.some((p) => p.id === s.parentSessionId));
            const children = wsSessions.filter((s) =>
                s.parentSessionId !== null && wsSessions.some((p) => p.id === s.parentSessionId));

            /** @type {Set<number>} */
            const hotParentSessionIds = new Set();
            for (const child of children) {
                const cKey = watchSessionKey(ws.id, child.id);
                const cPulse = lastPulseAtBySessionKey.get(cKey);
                if (
                    child.gates > 0
                    || isActiveLifecycle(child.lifecycle)
                    || (cPulse !== undefined && nowMs - cPulse < activityHoldMs)
                ) {
                    if (child.parentSessionId !== null) hotParentSessionIds.add(child.parentSessionId);
                }
            }

            roots.forEach((root, index) => {
                const address = formatSessionAddress(ws.name, root.name);
                const offset = sessionOverrides.get(address) ?? defaultRootSessionOffset(index);
                const az = anchor.azimuthRad + offset.dAzimuthRad;
                const el = anchor.elevationM + offset.dElevationM;
                const rad = Math.max(0.5, anchor.radiusM + offset.dRadiusM);
                const sKey = watchSessionKey(ws.id, root.id);
                const pulsedAt = lastPulseAtBySessionKey.get(sKey);
                const pulse = pulsedAt !== undefined && nowMs - pulsedAt < activityHoldMs
                    ? 1 - (nowMs - pulsedAt) / activityHoldMs
                    : 0;
                const hot = root.gates > 0
                    || isActiveLifecycle(root.lifecycle)
                    || pulse > 0
                    || hotParentSessionIds.has(root.id);
                const opacity = visibilityMode === "off"
                    ? 0
                    : visibilityMode === "passive"
                        ? (hot ? 1 : 0)
                        : (hot ? 1 : RESTING_OPACITY);

                const rootNode = Object.freeze({
                    id: `session:${ws.id}:${root.id}`,
                    kind: /** @type {const} */ ("session"),
                    workspaceId: ws.id,
                    workspaceName: ws.name,
                    sessionId: root.id,
                    address,
                    label: root.title ?? root.name,
                    tetherTo: wsNodeId,
                    swatch,
                    lifecycle: root.lifecycle,
                    gates: root.gates,
                    azimuthRad: az,
                    elevationM: el,
                    radiusM: rad,
                    position: cylindricalToCartesian(az, el, rad),
                    targetOpacity: opacity,
                    pulseStrength: round4(pulse),
                });
                nodes.push(rootNode);
                sessionNodesByKey.set(sKey, rootNode);
            });

            /** @type {Map<number, number>} */
            const childCountByParent = new Map();
            for (const child of children) {
                const pId = /** @type {number} */ (child.parentSessionId);
                const parentNode = sessionNodesByKey.get(watchSessionKey(ws.id, pId)) ?? wsNode;
                const satIndex = childCountByParent.get(pId) ?? 0;
                childCountByParent.set(pId, satIndex + 1);
                const address = formatSessionAddress(ws.name, child.name);
                const offset = sessionOverrides.get(address) ?? defaultSatelliteOffset(satIndex);
                const az = parentNode.azimuthRad + offset.dAzimuthRad;
                const el = parentNode.elevationM + offset.dElevationM;
                const rad = Math.max(0.5, parentNode.radiusM + offset.dRadiusM);
                const sKey = watchSessionKey(ws.id, child.id);
                const pulsedAt = lastPulseAtBySessionKey.get(sKey);
                const pulse = pulsedAt !== undefined && nowMs - pulsedAt < activityHoldMs
                    ? 1 - (nowMs - pulsedAt) / activityHoldMs
                    : 0;
                const hot = child.gates > 0 || isActiveLifecycle(child.lifecycle) || pulse > 0;
                const opacity = visibilityMode === "off"
                    ? 0
                    : visibilityMode === "passive"
                        ? (hot ? 1 : 0)
                        : (hot ? 1 : RESTING_OPACITY);

                const satNode = Object.freeze({
                    id: `session:${ws.id}:${child.id}`,
                    kind: /** @type {const} */ ("satellite"),
                    workspaceId: ws.id,
                    workspaceName: ws.name,
                    sessionId: child.id,
                    address,
                    label: child.title ?? child.name,
                    tetherTo: parentNode.id,
                    swatch,
                    lifecycle: child.lifecycle,
                    gates: child.gates,
                    azimuthRad: az,
                    elevationM: el,
                    radiusM: rad,
                    position: cylindricalToCartesian(az, el, rad),
                    targetOpacity: opacity,
                    pulseStrength: round4(pulse),
                });
                nodes.push(satNode);
                sessionNodesByKey.set(sKey, satNode);
            }
        }

        const openGates = [...state.gates.values()].filter((g) => activeWsIds.has(g.workspaceId));

        // {§xr-world-callouts} Project pinned human gates and TTL-bounded transient callouts onto peripheral anchors.
        /** @type {SpatialCallout[]} */
        const callouts = [];
        if (visibilityMode !== "off") {
            const fallbackPos = cylindricalToCartesian(
                WING_SLOT_DEGREES[0] * DEG_TO_RAD,
                DEFAULT_HUB_ELEVATION_M + 0.18,
                DEFAULT_HUB_RADIUS_M,
            );
            for (const gate of openGates) {
                const anchorNode = sessionNodesByKey.get(watchSessionKey(gate.workspaceId, gate.sessionId))
                    ?? workspaceNodesById.get(gate.workspaceId);
                callouts.push(Object.freeze({
                    id: `gate:${gate.key}`,
                    pinned: true,
                    tone: "gate",
                    anchorNodeId: anchorNode?.id ?? null,
                    address: gate.address,
                    text: gate.summary,
                    swatch: SEMANTIC_PALETTE.gate,
                    position: anchorNode?.position ?? fallbackPos,
                    createdAtMs: null,
                    expiresAtMs: null,
                }));
            }

            for (const item of transientCallouts) {
                const anchorNode = (item.sessionKey ? sessionNodesByKey.get(item.sessionKey) : undefined)
                    ?? (item.workspaceId !== null ? workspaceNodesById.get(item.workspaceId) : undefined);
                const swatch = item.tone === "failed"
                    ? SEMANTIC_PALETTE.failed
                    : (anchorNode?.swatch ?? SEMANTIC_PALETTE.gate);
                callouts.push(Object.freeze({
                    id: item.id,
                    pinned: false,
                    tone: item.tone,
                    anchorNodeId: anchorNode?.id ?? null,
                    address: item.address,
                    text: item.text,
                    swatch,
                    position: anchorNode?.position ?? fallbackPos,
                    createdAtMs: item.createdAtMs,
                    expiresAtMs: item.expiresAtMs,
                }));
            }
        }

        return Object.freeze({
            visibilityMode,
            nodes: Object.freeze(nodes),
            callouts: Object.freeze(callouts),
            counts: Object.freeze({
                workspaces: activeWorkspaces.length,
                activeSessions: activeSessionsCount,
                openGates: openGates.length,
            }),
        });
    }

    return {
        get visibilityMode() {
            return visibilityMode;
        },

        /** @param {VisibilityMode} next */
        setVisibilityMode(next) {
            if (next === "on" || next === "passive" || next === "off") {
                visibilityMode = next;
            }
        },

        /** Cycle `on -> passive -> off -> on` (for quick toggle controls). */
        cycleVisibilityMode() {
            visibilityMode = visibilityMode === "on"
                ? "passive"
                : visibilityMode === "passive"
                    ? "off"
                    : "on";
            return visibilityMode;
        },

        /**
         * Override a workspace hub's cylindrical coordinates (moving all tethered sessions rigidly with it).
         * @param {string} workspaceName
         * @param {CylindricalAnchor} anchor
         */
        setWorkspaceAnchor(workspaceName, anchor) {
            workspaceOverrides.set(workspaceName, {
                azimuthRad: anchor.azimuthRad,
                elevationM: anchor.elevationM,
                radiusM: Math.max(0.5, anchor.radiusM),
            });
        },

        /**
         * Override an individual session bubble's cylindrical offset relative to its parent hub/session.
         * @param {string} address
         * @param {CylindricalOffset} offset
         */
        setSessionOffset(address, offset) {
            sessionOverrides.set(address, {
                dAzimuthRad: offset.dAzimuthRad,
                dElevationM: offset.dElevationM,
                dRadiusM: offset.dRadiusM,
            });
        },

        resetLayout() {
            workspaceOverrides.clear();
            sessionOverrides.clear();
        },

        exportLayout() {
            return {
                workspaces: Object.fromEntries(workspaceOverrides),
                sessions: Object.fromEntries(sessionOverrides),
            };
        },

        /** @param {unknown} raw */
        importLayout(raw) {
            if (!isRecord(raw)) return;
            if (isRecord(raw.workspaces)) {
                for (const [name, entry] of Object.entries(raw.workspaces)) {
                    if (
                        isRecord(entry)
                        && typeof entry.azimuthRad === "number"
                        && typeof entry.elevationM === "number"
                        && typeof entry.radiusM === "number"
                    ) {
                        workspaceOverrides.set(name, {
                            azimuthRad: entry.azimuthRad,
                            elevationM: entry.elevationM,
                            radiusM: Math.max(0.5, entry.radiusM),
                        });
                    }
                }
            }
            if (isRecord(raw.sessions)) {
                for (const [addr, entry] of Object.entries(raw.sessions)) {
                    if (
                        isRecord(entry)
                        && typeof entry.dAzimuthRad === "number"
                        && typeof entry.dElevationM === "number"
                        && typeof entry.dRadiusM === "number"
                    ) {
                        sessionOverrides.set(addr, {
                            dAzimuthRad: entry.dAzimuthRad,
                            dElevationM: entry.dElevationM,
                            dRadiusM: entry.dRadiusM,
                        });
                    }
                }
            }
        },

        ingestCues,
        project,
    };
}
