/**
 * {§xr-spatial-audio} Zero-dependency Web Audio HRTF spatializer bound 1:1 to `topology.js`
 * `local-floor` `(x, y, z)` coordinates and `palette.js` workspace timbre slots (`0..7`).
 *
 * Enforces strict salience separation for multi-hour peripheral wear:
 * - Idle: zero active oscillators (`0.0` output).
 * - Routine `activity` (`loop/started`, `stream/concluded`): per-session cooldown + global voice cap,
 *   low-pass filtered (`< 900 Hz`) near-threshold micro-pluck (octave-shifted counterpoint for `satellite` children).
 * - Open human gates (`gates > 0` level state): gentle `0.25 Hz` breathing `sus4` dyad localized at the
 *   session's `(x, y, z)` (hydrating smoothly on snapshot or chiming softly on live `gate-opened`),
 *   moving live as orbs move and releasing immediately when `gates === 0`.
 * - Terminal/settlement edges (`gate-settled`, `terminated`, `notice`): consonant resolution (`accept` / `200`),
 *   soft park (`202`), muted release (`499` / `reject`), and low fifth drop (`>= 400`).
 */

import { workspacePaletteFor } from "./palette.js";
import { DEFAULT_HUB_ELEVATION_M } from "./topology.js";

/** @typedef {import("./topology.js").Vec3} Vec3 */
/** @typedef {import("./topology.js").ConstellationNode} ConstellationNode */
/** @typedef {import("./topology.js").PeripheralWorldFrame} PeripheralWorldFrame */
/** @typedef {import("./watch-store.js").SalienceCue} SalienceCue */

/**
 * @typedef {{
 *   value: number,
 *   setValueAtTime: (value: number, startTime: number) => unknown,
 *   linearRampToValueAtTime: (value: number, endTime: number) => unknown,
 *   exponentialRampToValueAtTime: (value: number, endTime: number) => unknown,
 *   setTargetAtTime?: (target: number, startTime: number, timeConstant: number) => unknown,
 *   cancelScheduledValues?: (startTime: number) => unknown,
 * }} AudioParamLike
 */

/**
 * @typedef {{
 *   connect: (destination: unknown) => unknown,
 *   disconnect: () => void,
 * }} AudioNodeLike
 */

/**
 * @typedef {AudioNodeLike & {
 *   readonly gain: AudioParamLike,
 * }} GainNodeLike
 */

/**
 * @typedef {AudioNodeLike & {
 *   type: "sine" | "triangle" | "sawtooth" | "square" | "custom",
 *   readonly frequency: AudioParamLike,
 *   onended: ((event?: Event) => void) | null,
 *   start: (when?: number) => void,
 *   stop: (when?: number) => void,
 * }} OscillatorNodeLike
 */

/**
 * @typedef {AudioNodeLike & {
 *   type: "lowpass" | "highpass" | "bandpass" | "lowshelf" | "highshelf" | "peaking" | "notch" | "allpass",
 *   readonly frequency: AudioParamLike,
 *   readonly Q: AudioParamLike,
 * }} BiquadFilterNodeLike
 */

/**
 * @typedef {AudioNodeLike & {
 *   panningModel: "HRTF" | "equalpower",
 *   distanceModel: "inverse" | "linear" | "exponential",
 *   refDistance: number,
 *   maxDistance: number,
 *   rolloffFactor: number,
 *   coneInnerAngle: number,
 *   coneOuterAngle: number,
 *   coneOuterGain: number,
 *   readonly positionX?: AudioParamLike,
 *   readonly positionY?: AudioParamLike,
 *   readonly positionZ?: AudioParamLike,
 *   setPosition?: (x: number, y: number, z: number) => void,
 * }} PannerNodeLike
 */

/**
 * @typedef {{
 *   readonly positionX?: AudioParamLike,
 *   readonly positionY?: AudioParamLike,
 *   readonly positionZ?: AudioParamLike,
 *   readonly forwardX?: AudioParamLike,
 *   readonly forwardY?: AudioParamLike,
 *   readonly forwardZ?: AudioParamLike,
 *   readonly upX?: AudioParamLike,
 *   readonly upY?: AudioParamLike,
 *   readonly upZ?: AudioParamLike,
 *   setPosition?: (x: number, y: number, z: number) => void,
 *   setOrientation?: (fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) => void,
 * }} AudioListenerLike
 */

/**
 * @typedef {{
 *   readonly state: string,
 *   readonly currentTime: number,
 *   readonly destination: unknown,
 *   readonly listener: AudioListenerLike,
 *   createGain: () => GainNodeLike,
 *   createOscillator: () => OscillatorNodeLike,
 *   createBiquadFilter: () => BiquadFilterNodeLike,
 *   createPanner: () => PannerNodeLike,
 *   resume: () => Promise<void>,
 *   close: () => Promise<void>,
 * }} AudioContextLike
 */

/**
 * @typedef {{
 *   readonly position: Vec3,
 *   readonly forward: Vec3,
 *   readonly up: Vec3,
 * }} ListenerPose
 */

/**
 * @typedef {{
 *   readonly slot: number,
 *   readonly note: string,
 *   readonly baseHz: number,
 *   readonly wave: "sine" | "triangle",
 * }} TimbreRegister
 */

const DEFAULT_FALLBACK_POSITION = Object.freeze({ x: 0, y: DEFAULT_HUB_ELEVATION_M, z: -1.85 });

/** @type {ListenerPose} */
const DEFAULT_LISTENER_POSE = Object.freeze({
    position: Object.freeze({ x: 0, y: DEFAULT_HUB_ELEVATION_M, z: 0 }),
    forward: Object.freeze({ x: 0, y: 0, z: -1 }),
    up: Object.freeze({ x: 0, y: 1, z: 0 }),
});

/**
 * {§xr-spatial-audio} Consonant D-major add6/add9 voicings (`146.83 Hz`–`440 Hz`) paired 1:1 with
 * `WORKSPACE_PALETTE` slots (`0..7`) so any subset of concurrent workspaces forms a non-dissonant chord.
 * @type {readonly TimbreRegister[]}
 */
export const TIMBRE_REGISTERS = Object.freeze([
    Object.freeze({ slot: 0, note: "D3", baseHz: 146.83, wave: "sine" }),
    Object.freeze({ slot: 1, note: "F#3", baseHz: 185.0, wave: "triangle" }),
    Object.freeze({ slot: 2, note: "A3", baseHz: 220.0, wave: "sine" }),
    Object.freeze({ slot: 3, note: "B3", baseHz: 246.94, wave: "triangle" }),
    Object.freeze({ slot: 4, note: "D4", baseHz: 293.66, wave: "sine" }),
    Object.freeze({ slot: 5, note: "E4", baseHz: 329.63, wave: "triangle" }),
    Object.freeze({ slot: 6, note: "F#4", baseHz: 369.99, wave: "sine" }),
    Object.freeze({ slot: 7, note: "A4", baseHz: 440.0, wave: "triangle" }),
]);

/**
 * {§xr-spatial-audio} Resolve the deterministic harmonic timbre register (`0..7`) for `workspaceId`.
 * @param {number} workspaceId
 * @returns {TimbreRegister}
 */
export function timbreForWorkspace(workspaceId) {
    const swatch = workspacePaletteFor(workspaceId);
    return TIMBRE_REGISTERS[swatch.slot];
}

/** @param {number} value */
const clamp01 = (value) => (Number.isFinite(value) ? (value <= 0 ? 0 : value >= 1 ? 1 : value) : 0);

/** @returns {AudioContextLike | null} */
function defaultCreateAudioContext() {
    if (typeof window !== "undefined" && typeof window.AudioContext === "function") {
        return /** @type {AudioContextLike} */ (
            /** @type {unknown} */ (new window.AudioContext({ latencyHint: "interactive" }))
        );
    }
    return null;
}

/**
 * @param {AudioParamLike} param
 * @param {number} value
 * @param {number} timeSec
 * @param {boolean} smooth
 */
function applyParam(param, value, timeSec, smooth) {
    if (smooth && typeof param.setTargetAtTime === "function") {
        param.setTargetAtTime(value, timeSec, 0.03);
    } else {
        param.setValueAtTime(value, timeSec);
    }
    param.value = value;
}

/**
 * @param {PannerNodeLike} panner
 * @param {Vec3} position
 * @param {number} timeSec
 * @param {boolean} smooth
 */
function setPannerPosition(panner, position, timeSec, smooth) {
    if (panner.positionX && panner.positionY && panner.positionZ) {
        applyParam(panner.positionX, position.x, timeSec, smooth);
        applyParam(panner.positionY, position.y, timeSec, smooth);
        applyParam(panner.positionZ, position.z, timeSec, smooth);
    } else {
        panner.setPosition?.(position.x, position.y, position.z);
    }
}

/**
 * @param {AudioListenerLike} listener
 * @param {ListenerPose} pose
 * @param {number} timeSec
 */
function applyListenerPose(listener, pose, timeSec) {
    const { position, forward, up } = pose;
    if (listener.positionX && listener.positionY && listener.positionZ) {
        applyParam(listener.positionX, position.x, timeSec, false);
        applyParam(listener.positionY, position.y, timeSec, false);
        applyParam(listener.positionZ, position.z, timeSec, false);
    } else {
        listener.setPosition?.(position.x, position.y, position.z);
    }

    if (
        listener.forwardX
        && listener.forwardY
        && listener.forwardZ
        && listener.upX
        && listener.upY
        && listener.upZ
    ) {
        applyParam(listener.forwardX, forward.x, timeSec, false);
        applyParam(listener.forwardY, forward.y, timeSec, false);
        applyParam(listener.forwardZ, forward.z, timeSec, false);
        applyParam(listener.upX, up.x, timeSec, false);
        applyParam(listener.upY, up.y, timeSec, false);
        applyParam(listener.upZ, up.z, timeSec, false);
    } else {
        listener.setOrientation?.(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
}

/**
 * @param {AudioContextLike} ctx
 * @param {Vec3} position
 * @returns {PannerNodeLike}
 */
function createHrtfPanner(ctx, position) {
    const panner = ctx.createPanner();
    panner.panningModel = "HRTF";
    panner.distanceModel = "inverse";
    panner.refDistance = 1.2;
    panner.maxDistance = 12;
    panner.rolloffFactor = 1;
    panner.coneInnerAngle = 360;
    panner.coneOuterAngle = 360;
    panner.coneOuterGain = 1;
    setPannerPosition(panner, position, ctx.currentTime, false);
    return panner;
}

/**
 * Select gated constellation nodes to sustain (`session`/`satellite` nodes with `gates > 0`,
 * falling back to the `workspace` hub only when no child session node carries the workspace's open gate).
 * @param {PeripheralWorldFrame} frame
 * @returns {ConstellationNode[]}
 */
function selectGatedNodes(frame) {
    /** @type {ConstellationNode[]} */
    const gatedSessions = [];
    /** @type {Set<number>} */
    const coveredWorkspaces = new Set();
    for (const node of frame.nodes) {
        if (node.kind !== "workspace" && node.gates > 0) {
            gatedSessions.push(node);
            coveredWorkspaces.add(node.workspaceId);
        }
    }
    for (const node of frame.nodes) {
        if (node.kind === "workspace" && node.gates > 0 && !coveredWorkspaces.has(node.workspaceId)) {
            gatedSessions.push(node);
        }
    }
    return gatedSessions;
}

/**
 * Resolve the target `ConstellationNode` for an edge `SalienceCue`.
 * @param {PeripheralWorldFrame} frame
 * @param {number | null} workspaceId
 * @param {number | null} sessionId
 * @returns {ConstellationNode | undefined}
 */
function findNodeForCue(frame, workspaceId, sessionId) {
    if (workspaceId === null) return undefined;
    if (sessionId !== null) {
        const exact = frame.nodes.find(
            (node) => node.workspaceId === workspaceId && node.sessionId === sessionId,
        );
        if (exact) return exact;
    }
    return frame.nodes.find((node) => node.kind === "workspace" && node.workspaceId === workspaceId);
}

/**
 * {§xr-spatial-audio} Create the salience-separated Web Audio HRTF spatializer.
 * @param {{
 *   readonly createAudioContext?: () => AudioContextLike | null,
 *   readonly initialGain?: number,
 *   readonly initialMuted?: boolean,
 *   readonly activityCooldownMs?: number,
 *   readonly maxTransientVoices?: number,
 * }} [options]
 */
export function createSpatialAudioEngine({
    createAudioContext = defaultCreateAudioContext,
    initialGain = 0.35,
    initialMuted = false,
    activityCooldownMs = 1600,
    maxTransientVoices = 6,
} = {}) {
    let gain = clamp01(initialGain);
    let muted = Boolean(initialMuted);
    let disposed = false;
    /** @type {ListenerPose} */
    let listenerPose = DEFAULT_LISTENER_POSE;
    /** @type {PeripheralWorldFrame | null} */
    let latestFrame = null;

    /** @type {AudioContextLike | null} */
    let ctx = null;
    /** @type {GainNodeLike | null} */
    let masterGain = null;

    /** @type {Map<string, number>} */
    const lastActivityAtBySession = new Map();

    /**
     * @type {Set<{
     *   readonly endsAtSec: number,
     *   readonly cleanup: () => void,
     * }>}
     */
    const activeTransients = new Set();

    /**
     * @type {Map<string, {
     *   readonly nodeId: string,
     *   readonly panner: PannerNodeLike,
     *   readonly voiceGain: GainNodeLike,
     *   readonly stop: (immediate: boolean) => void,
     * }>}
     */
    const activeGates = new Map();

    function syncMasterGain() {
        if (!ctx || !masterGain) return;
        const effective = muted ? 0 : gain;
        applyParam(masterGain.gain, effective, ctx.currentTime, true);
    }

    function ensureContext() {
        if (disposed) return null;
        if (ctx !== null) return ctx;
        const created = createAudioContext();
        if (!created) return null;
        ctx = created;
        masterGain = created.createGain();
        const initialEffective = muted ? 0 : gain;
        applyParam(masterGain.gain, initialEffective, created.currentTime, false);
        masterGain.connect(created.destination);
        applyListenerPose(created.listener, listenerPose, created.currentTime);
        return created;
    }

    /** @param {number} currentTimeSec */
    function pruneExpiredTransients(currentTimeSec) {
        for (const voice of activeTransients) {
            if (voice.endsAtSec <= currentTimeSec) {
                voice.cleanup();
                activeTransients.delete(voice);
            }
        }
    }

    /** @param {boolean} immediate */
    function stopAllGates(immediate) {
        for (const entry of activeGates.values()) {
            entry.stop(immediate);
        }
        activeGates.clear();
    }

    function stopAllTransients() {
        for (const voice of activeTransients) {
            voice.cleanup();
        }
        activeTransients.clear();
    }

    /**
     * Start or update level-triggered `sus4` breathing suspensions for currently open human gates.
     * @param {PeripheralWorldFrame} frame
     * @param {ReadonlySet<string>} newlyOpenedGateSessionKeys
     */
    function reconcileGateSuspensions(frame, newlyOpenedGateSessionKeys) {
        if (!ctx || !masterGain || disposed || muted || ctx.state !== "running") {
            stopAllGates(false);
            return;
        }
        const activeCtx = ctx;
        const outMaster = masterGain;
        const t = activeCtx.currentTime;
        const desiredNodes = selectGatedNodes(frame);
        const desiredIds = new Set(desiredNodes.map((n) => n.id));

        for (const [nodeId, existing] of activeGates) {
            if (!desiredIds.has(nodeId)) {
                existing.stop(false);
                activeGates.delete(nodeId);
            }
        }

        for (const node of desiredNodes) {
            const current = activeGates.get(node.id);
            if (current) {
                setPannerPosition(current.panner, node.position, t, true);
                continue;
            }

            const timbre = timbreForWorkspace(node.workspaceId);
            const panner = createHrtfPanner(activeCtx, node.position);
            const filter = activeCtx.createBiquadFilter();
            filter.type = "lowpass";
            applyParam(filter.frequency, 720, t, false);
            applyParam(filter.Q, 0.7, t, false);

            const voiceGain = activeCtx.createGain();
            const isLiveOpen = node.sessionId !== null
                && newlyOpenedGateSessionKeys.has(`${node.workspaceId}:${node.sessionId}`);
            applyParam(voiceGain.gain, 0.0001, t, false);
            if (isLiveOpen) {
                voiceGain.gain.linearRampToValueAtTime(0.11, t + 0.03);
                voiceGain.gain.exponentialRampToValueAtTime(0.042, t + 0.32);
            } else {
                voiceGain.gain.linearRampToValueAtTime(0.042, t + 0.35);
            }

            const oscRoot = activeCtx.createOscillator();
            oscRoot.type = "sine";
            applyParam(oscRoot.frequency, timbre.baseHz, t, false);

            const oscSus = activeCtx.createOscillator();
            oscSus.type = "sine";
            applyParam(oscSus.frequency, Math.round(timbre.baseHz * (4 / 3) * 100) / 100, t, false);

            const lfo = activeCtx.createOscillator();
            lfo.type = "sine";
            applyParam(lfo.frequency, 0.25, t, false);
            const lfoDepth = activeCtx.createGain();
            applyParam(lfoDepth.gain, 0.016, t, false);

            oscRoot.connect(filter);
            oscSus.connect(filter);
            filter.connect(voiceGain);
            lfo.connect(lfoDepth);
            lfoDepth.connect(voiceGain.gain);
            voiceGain.connect(panner);
            panner.connect(outMaster);

            oscRoot.start(t);
            oscSus.start(t);
            lfo.start(t);

            let stopped = false;
            /** @param {boolean} immediate */
            const stop = (immediate) => {
                if (stopped) return;
                stopped = true;
                const stopBase = activeCtx.currentTime;
                const disconnectAll = () => {
                    try {
                        oscRoot.disconnect();
                        oscSus.disconnect();
                        lfo.disconnect();
                        lfoDepth.disconnect();
                        filter.disconnect();
                        voiceGain.disconnect();
                        panner.disconnect();
                    } catch {
                        // Ignore post-close disconnect errors.
                    }
                };
                if (immediate) {
                    try {
                        oscRoot.stop(stopBase);
                        oscSus.stop(stopBase);
                        lfo.stop(stopBase);
                    } catch {
                        // Already stopped.
                    }
                    disconnectAll();
                    return;
                }
                voiceGain.gain.cancelScheduledValues?.(stopBase);
                voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), stopBase);
                voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopBase + 0.08);
                const endAt = stopBase + 0.09;
                oscRoot.onended = disconnectAll;
                try {
                    oscRoot.stop(endAt);
                    oscSus.stop(endAt);
                    lfo.stop(endAt);
                } catch {
                    disconnectAll();
                }
            };

            activeGates.set(node.id, {
                nodeId: node.id,
                panner,
                voiceGain,
                stop,
            });
        }
    }

    /**
     * Schedule a self-cleaning spatialized transient note or two-note motif.
     * @param {{
     *   readonly position: Vec3,
     *   readonly wave: "sine" | "triangle",
     *   readonly startHz: number,
     *   readonly secondHz?: number,
     *   readonly stepAtSec?: number,
     *   readonly peakGain: number,
     *   readonly durationSec: number,
     *   readonly cutoffHz: number,
     * }} spec
     */
    function triggerSpatialMotif({
        position,
        wave,
        startHz,
        secondHz,
        stepAtSec = 0.1,
        peakGain,
        durationSec,
        cutoffHz,
    }) {
        if (!ctx || !masterGain || disposed || muted || ctx.state !== "running") return;
        const activeCtx = ctx;
        const t = activeCtx.currentTime;

        const panner = createHrtfPanner(activeCtx, position);
        const filter = activeCtx.createBiquadFilter();
        filter.type = "lowpass";
        applyParam(filter.frequency, cutoffHz, t, false);
        applyParam(filter.Q, 0.7, t, false);

        const voiceGain = activeCtx.createGain();
        applyParam(voiceGain.gain, 0.0001, t, false);
        voiceGain.gain.linearRampToValueAtTime(peakGain, t + 0.012);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, t + durationSec);

        const osc = activeCtx.createOscillator();
        osc.type = wave;
        applyParam(osc.frequency, startHz, t, false);
        if (secondHz !== undefined) {
            osc.frequency.setValueAtTime(secondHz, t + stepAtSec);
        }

        osc.connect(filter);
        filter.connect(voiceGain);
        voiceGain.connect(panner);
        panner.connect(masterGain);

        let cleaned = false;
        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            try {
                osc.disconnect();
                filter.disconnect();
                voiceGain.disconnect();
                panner.disconnect();
            } catch {
                // Ignore post-close disconnect errors.
            }
        };

        const endsAtSec = t + durationSec + 0.02;
        const record = { endsAtSec, cleanup };
        activeTransients.add(record);
        osc.onended = () => {
            cleanup();
            activeTransients.delete(record);
        };
        osc.start(t);
        osc.stop(endsAtSec);
    }

    /**
     * Synchronize spatial `PannerNode` positions, open-gate harmonic suspensions, and edge `SalienceCue`s.
     * @param {PeripheralWorldFrame} frame
     * @param {readonly SalienceCue[]} [cues]
     * @param {number} [nowMs]
     */
    function syncFrame(frame, cues = [], nowMs = Date.now()) {
        latestFrame = frame;
        if (!ctx || disposed) return;

        pruneExpiredTransients(ctx.currentTime);

        /** @type {Set<string>} */
        const newlyOpenedGateSessions = new Set();
        for (const cue of cues) {
            if (cue.kind === "gate-opened") {
                newlyOpenedGateSessions.add(`${cue.workspaceId}:${cue.sessionId}`);
            }
        }

        reconcileGateSuspensions(frame, newlyOpenedGateSessions);

        if (muted || ctx.state !== "running") return;

        for (const cue of cues) {
            const node = findNodeForCue(frame, cue.workspaceId, cue.sessionId);
            const position = node?.position ?? DEFAULT_FALLBACK_POSITION;
            const timbre = cue.workspaceId !== null
                ? timbreForWorkspace(cue.workspaceId)
                : TIMBRE_REGISTERS[0];

            switch (cue.kind) {
                case "activity": {
                    const sessionKey = `${cue.workspaceId}:${cue.sessionId}`;
                    const prevAt = lastActivityAtBySession.get(sessionKey);
                    if (prevAt !== undefined && nowMs - prevAt < activityCooldownMs) break;
                    if (activeTransients.size >= maxTransientVoices) break;
                    lastActivityAtBySession.set(sessionKey, nowMs);

                    const isSatellite = node?.kind === "satellite";
                    triggerSpatialMotif({
                        position,
                        wave: timbre.wave,
                        startHz: isSatellite ? timbre.baseHz * 2 : timbre.baseHz,
                        peakGain: isSatellite ? 0.065 : 0.105,
                        durationSec: isSatellite ? 0.14 : 0.18,
                        cutoffHz: 820,
                    });
                    break;
                }

                case "gate-settled": {
                    const positive = cue.resolution === "accept"
                        || cue.resolution === "submitted"
                        || cue.resolution === "settled";
                    if (positive) {
                        triggerSpatialMotif({
                            position,
                            wave: "sine",
                            startHz: Math.round(timbre.baseHz * (4 / 3) * 100) / 100,
                            secondHz: Math.round(timbre.baseHz * 1.5 * 100) / 100,
                            stepAtSec: 0.09,
                            peakGain: 0.13,
                            durationSec: 0.28,
                            cutoffHz: 1100,
                        });
                    } else {
                        triggerSpatialMotif({
                            position,
                            wave: "sine",
                            startHz: timbre.baseHz,
                            secondHz: Math.round(timbre.baseHz * (8 / 9) * 100) / 100,
                            stepAtSec: 0.08,
                            peakGain: 0.075,
                            durationSec: 0.2,
                            cutoffHz: 520,
                        });
                    }
                    break;
                }

                case "terminated": {
                    if (cue.status === 200) {
                        triggerSpatialMotif({
                            position,
                            wave: timbre.wave,
                            startHz: timbre.baseHz,
                            secondHz: Math.round(timbre.baseHz * 1.5 * 100) / 100,
                            stepAtSec: 0.11,
                            peakGain: 0.13,
                            durationSec: 0.32,
                            cutoffHz: 1050,
                        });
                    } else if (cue.status === 202) {
                        triggerSpatialMotif({
                            position,
                            wave: "sine",
                            startHz: Math.round(timbre.baseHz * 1.25 * 100) / 100,
                            secondHz: timbre.baseHz,
                            stepAtSec: 0.09,
                            peakGain: 0.07,
                            durationSec: 0.22,
                            cutoffHz: 680,
                        });
                    } else if (cue.status === 499) {
                        triggerSpatialMotif({
                            position,
                            wave: "sine",
                            startHz: Math.round(timbre.baseHz * 0.75 * 100) / 100,
                            peakGain: 0.06,
                            durationSec: 0.15,
                            cutoffHz: 420,
                        });
                    } else if (cue.status >= 400) {
                        triggerSpatialMotif({
                            position,
                            wave: "triangle",
                            startHz: 196.0,
                            secondHz: 130.81,
                            stepAtSec: 0.12,
                            peakGain: 0.16,
                            durationSec: 0.38,
                            cutoffHz: 210,
                        });
                    }
                    break;
                }

                case "notice": {
                    if (cue.level === "warning" || cue.level === "error") {
                        triggerSpatialMotif({
                            position,
                            wave: "triangle",
                            startHz: 220.0,
                            secondHz: 196.0,
                            stepAtSec: 0.1,
                            peakGain: 0.11,
                            durationSec: 0.26,
                            cutoffHz: 540,
                        });
                    }
                    break;
                }

                default:
                    break;
            }
        }
    }

    return {
        get gain() {
            return gain;
        },

        get muted() {
            return muted;
        },

        get unlocked() {
            return ctx !== null && ctx.state === "running";
        },

        get activeGateCount() {
            return activeGates.size;
        },

        get activeTransientCount() {
            if (ctx) pruneExpiredTransients(ctx.currentTime);
            return activeTransients.size;
        },

        /**
         * Create/resume the underlying `AudioContext` inside a user gesture and start any pending gate suspensions.
         * @returns {Promise<boolean>}
         */
        async unlock() {
            const activeCtx = ensureContext();
            if (!activeCtx) return false;
            if (activeCtx.state !== "running") {
                await activeCtx.resume().catch(() => {});
            }
            syncMasterGain();
            if (latestFrame && activeCtx.state === "running") {
                reconcileGateSuspensions(latestFrame, new Set());
            }
            return activeCtx.state === "running";
        },

        /** @param {number} nextGain */
        setGain(nextGain) {
            gain = clamp01(nextGain);
            syncMasterGain();
        },

        /** @param {boolean} nextMuted */
        setMuted(nextMuted) {
            const boolMuted = Boolean(nextMuted);
            if (muted === boolMuted) return muted;
            muted = boolMuted;
            syncMasterGain();
            if (muted) {
                stopAllGates(false);
                stopAllTransients();
            } else if (latestFrame && ctx && ctx.state === "running") {
                reconcileGateSuspensions(latestFrame, new Set());
            }
            return muted;
        },

        toggleMuted() {
            return this.setMuted(!muted);
        },

        /** @param {ListenerPose} nextPose */
        setListenerPose(nextPose) {
            listenerPose = nextPose;
            if (ctx && !disposed) {
                applyListenerPose(ctx.listener, nextPose, ctx.currentTime);
            }
        },

        syncFrame,

        async dispose() {
            if (disposed) return;
            disposed = true;
            stopAllGates(true);
            stopAllTransients();
            const closing = ctx;
            ctx = null;
            masterGain = null;
            if (closing) {
                await closing.close().catch(() => {});
            }
        },
    };
}
