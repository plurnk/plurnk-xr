import assert from "node:assert/strict";
import { test } from "node:test";
import {
    TIMBRE_REGISTERS,
    createSpatialAudioEngine,
    timbreForWorkspace,
} from "../xr/engine/audio.js";
import { WORKSPACE_PALETTE } from "../xr/engine/palette.js";
import { createPeripheralTopology } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";

/**
 * Create a deterministic Web Audio API graph double for inspecting HRTF panners,
 * oscillators, filters, listener poses, and lifecycle cleanup.
 */
function createFakeAudioHarness() {
    let currentTime = 0;
    let state = "suspended";
    let closed = false;

    /** @param {number} initial */
    const makeParam = (initial = 0) => {
        /** @type {Array<{ readonly op: string, readonly value: number, readonly time: number }>} */
        const events = [];
        const param = {
            value: initial,
            events,
            /** @param {number} v @param {number} t */
            setValueAtTime(v, t) {
                param.value = v;
                events.push({ op: "setValue", value: v, time: t });
            },
            /** @param {number} v @param {number} t */
            linearRampToValueAtTime(v, t) {
                param.value = v;
                events.push({ op: "linearRamp", value: v, time: t });
            },
            /** @param {number} v @param {number} t */
            exponentialRampToValueAtTime(v, t) {
                param.value = v;
                events.push({ op: "expRamp", value: v, time: t });
            },
            /** @param {number} v @param {number} t */
            setTargetAtTime(v, t) {
                param.value = v;
                events.push({ op: "setTarget", value: v, time: t });
            },
            /** @param {number} t */
            cancelScheduledValues(t) {
                events.push({ op: "cancel", value: param.value, time: t });
            },
        };
        return param;
    };

    /** @type {Array<{ panner: import("../xr/engine/audio.js").PannerNodeLike & { positionX: ReturnType<typeof makeParam>, positionY: ReturnType<typeof makeParam>, positionZ: ReturnType<typeof makeParam>, disconnected: boolean } }>} */
    const panners = [];
    /** @type {Array<{ osc: import("../xr/engine/audio.js").OscillatorNodeLike & { frequency: ReturnType<typeof makeParam>, startedAt: number | null, stoppedAt: number | null, disconnected: boolean } }>} */
    const oscillators = [];
    /** @type {Array<{ filter: import("../xr/engine/audio.js").BiquadFilterNodeLike & { frequency: ReturnType<typeof makeParam> } }>} */
    const filters = [];
    /** @type {Array<{ gainNode: import("../xr/engine/audio.js").GainNodeLike & { gain: ReturnType<typeof makeParam> } }>} */
    const gains = [];

    const listener = {
        positionX: makeParam(0),
        positionY: makeParam(0),
        positionZ: makeParam(0),
        forwardX: makeParam(0),
        forwardY: makeParam(0),
        forwardZ: makeParam(-1),
        upX: makeParam(0),
        upY: makeParam(1),
        upZ: makeParam(0),
    };

    /** @type {import("../xr/engine/audio.js").AudioContextLike} */
    const context = {
        get state() {
            return state;
        },
        get currentTime() {
            return currentTime;
        },
        destination: { kind: "destination" },
        listener,
        createGain() {
            const gainNode = {
                gain: makeParam(1),
                connect() {},
                disconnect() {},
            };
            gains.push({ gainNode });
            return gainNode;
        },
        createOscillator() {
            const osc = {
                /** @type {"sine" | "triangle" | "sawtooth" | "square" | "custom"} */
                type: "sine",
                frequency: makeParam(440),
                /** @type {((event?: Event) => void) | null} */
                onended: null,
                /** @type {number | null} */
                startedAt: null,
                /** @type {number | null} */
                stoppedAt: null,
                disconnected: false,
                connect() {},
                disconnect() {
                    osc.disconnected = true;
                },
                start(when = currentTime) {
                    osc.startedAt = when;
                },
                stop(when = currentTime) {
                    osc.stoppedAt = when;
                },
            };
            oscillators.push({ osc });
            return osc;
        },
        createBiquadFilter() {
            const filter = {
                /** @type {"lowpass" | "highpass" | "bandpass" | "lowshelf" | "highshelf" | "peaking" | "notch" | "allpass"} */
                type: "lowpass",
                frequency: makeParam(350),
                Q: makeParam(1),
                connect() {},
                disconnect() {},
            };
            filters.push({ filter });
            return filter;
        },
        createPanner() {
            const panner = {
                /** @type {"HRTF" | "equalpower"} */
                panningModel: "equalpower",
                /** @type {"inverse" | "linear" | "exponential"} */
                distanceModel: "linear",
                refDistance: 1,
                maxDistance: 10000,
                rolloffFactor: 1,
                coneInnerAngle: 360,
                coneOuterAngle: 360,
                coneOuterGain: 0,
                positionX: makeParam(0),
                positionY: makeParam(0),
                positionZ: makeParam(0),
                disconnected: false,
                connect() {},
                disconnect() {
                    panner.disconnected = true;
                },
            };
            panners.push({ panner });
            return panner;
        },
        async resume() {
            state = "running";
        },
        async close() {
            state = "closed";
            closed = true;
        },
    };

    return {
        context,
        panners,
        oscillators,
        filters,
        gains,
        listener,
        get closed() {
            return closed;
        },
        /** @param {number} dtSec */
        advance(dtSec) {
            currentTime = Math.round((currentTime + dtSec) * 1000) / 1000;
            for (const { osc } of oscillators) {
                if (osc.stoppedAt !== null && osc.stoppedAt <= currentTime && osc.onended) {
                    const cb = osc.onended;
                    osc.onended = null;
                    cb();
                }
            }
        },
    };
}

test("{§xr-spatial-audio} timbre registers pair 1:1 with OKLCH workspace slots and idle snapshot stays silent", async () => {
    assert.equal(TIMBRE_REGISTERS.length, WORKSPACE_PALETTE.length);
    for (let id = 1; id <= 8; id += 1) {
        assert.equal(timbreForWorkspace(id).slot, id - 1);
    }

    const harness = createFakeAudioHarness();
    const audio = createSpatialAudioEngine({
        createAudioContext: () => harness.context,
        initialGain: 0.4,
    });
    const topology = createPeripheralTopology();

    // Idle snapshot with a completed session -> zero oscillators allocated
    const snap = reduceWatchEnvelope(createWatchState(), {
        id: 1,
        event: "notifications/snapshot",
        timestamp: 1000,
        workspaceId: null,
        sessionId: null,
        data: {
            reason: "initial",
            epoch: "e1",
            latestId: 1,
            workspaces: [{ id: 1, name: "hobby", projectRoot: "/hobby", projectLabel: "hobby" }],
            sessions: [{
                workspaceId: 1,
                id: 10,
                name: "session1",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "completed",
                gates: 0,
                reply: { id: 1, coordinate: "1/1/1", completion: 200, at: 900, excerpt: "done", continued: false },
            }],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    });

    await audio.unlock();
    assert.equal(audio.unlocked, true);
    assert.equal(harness.listener.positionY.value, 1.35, "default listener sits at 1.35m ear level");

    const frame = topology.project(snap.state, 1000);
    audio.syncFrame(frame, snap.cues, 1000);
    assert.equal(harness.oscillators.length, 0, "true silence when idle");
    assert.equal(audio.activeGateCount, 0);
    assert.equal(audio.activeTransientCount, 0);

    await audio.dispose();
    assert.equal(harness.closed, true);
});

test("{§xr-spatial-audio} HRTF panners bind 1:1 to orb (x, y, z), enforce refractory/polyphony bounds, and track live gate moves", async () => {
    const harness = createFakeAudioHarness();
    const audio = createSpatialAudioEngine({
        createAudioContext: () => harness.context,
        initialGain: 0.5,
        activityCooldownMs: 1600,
        maxTransientVoices: 2,
    });
    const topology = createPeripheralTopology();
    await audio.unlock();

    // 1. Hydrate snapshot with an ALREADY OPEN gate -> level-triggered sus4 suspension starts immediately!
    let state = reduceWatchEnvelope(createWatchState(), {
        id: 1,
        event: "notifications/snapshot",
        timestamp: 1000,
        workspaceId: null,
        sessionId: null,
        data: {
            reason: "initial",
            epoch: "e1",
            latestId: 1,
            workspaces: [
                { id: 1, name: "left-ws", projectRoot: "/left", projectLabel: "left-ws" },
                { id: 2, name: "right-ws", projectRoot: "/right", projectLabel: "right-ws" },
            ],
            sessions: [
                {
                    workspaceId: 1,
                    id: 10,
                    name: "s1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "running",
                    gates: 1,
                    reply: null,
                },
                {
                    workspaceId: 2,
                    id: 20,
                    name: "s2",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "running",
                    gates: 0,
                    opening: "Build renderer",
                    reply: null,
                },
                {
                    workspaceId: 2,
                    id: 21,
                    name: "worker1",
                    parentSessionId: 20,
                    parentName: "s2",
                    parentOrigin: "model",
                    kind: "work",
                    lifecycle: "running",
                    gates: 0,
                    opening: "Check shaders",
                    reply: null,
                },
            ],
            proposals: [{
                logEntryId: 55,
                sessionId: 10,
                session: "s1",
                loopId: 1,
                turnId: 1,
                coordinate: "1/1/1",
                op: "sh",
                target: { scheme: "sh", authority: null, pathname: null },
                body: "npm test",
                attrs: {},
                owner: "client",
                disposition: { decision: "review" },
                subject: { type: "command", command: "npm test", cwd: "/left" },
            }],
            interactions: [],
            omitted: 0,
        },
    }).state;

    let frame = topology.project(state, 1000);
    audio.syncFrame(frame, [], 1000);

    assert.equal(audio.activeGateCount, 1, "open snapshot gate sustains harmonic suspension");
    const gatedSessionNode = frame.nodes.find((n) => n.id === "session:1:10");
    assert.ok(gatedSessionNode);
    const gatePanner = harness.panners[0].panner;
    assert.equal(gatePanner.panningModel, "HRTF");
    assert.deepEqual(
        {
            x: gatePanner.positionX.value,
            y: gatePanner.positionY.value,
            z: gatePanner.positionZ.value,
        },
        gatedSessionNode.position,
        "gate PannerNode (x, y, z) equals gated orb (x, y, z)",
    );

    // 2. Dragging workspace hub moves tethered session orb AND updates gate PannerNode (x, y, z) 1:1
    topology.setWorkspaceAnchor("left-ws", { azimuthRad: -1.1, elevationM: 1.62, radiusM: 2.2 });
    frame = topology.project(state, 1050);
    audio.syncFrame(frame, [], 1050);
    const movedGatedNode = frame.nodes.find((n) => n.id === "session:1:10");
    assert.ok(movedGatedNode);
    assert.deepEqual(
        {
            x: gatePanner.positionX.value,
            y: gatePanner.positionY.value,
            z: gatePanner.positionZ.value,
        },
        movedGatedNode.position,
        "moving workspace hub moves tethered gate PannerNode in lockstep",
    );

    // 3. Updating listener pose from WebXR head tracking updates AudioListener orientation & position
    audio.setListenerPose({
        position: { x: 0.1, y: 1.58, z: -0.05 },
        forward: { x: -0.7, y: 0, z: -0.71 },
        up: { x: 0, y: 1, z: 0 },
    });
    assert.equal(harness.listener.positionY.value, 1.58);
    assert.equal(harness.listener.forwardX.value, -0.7);

    // 4. Routine activity cues: refractory cooldown on same session + satellite octave counterpoint
    const act1 = reduceWatchEnvelope(state, {
        id: 2,
        event: "stream/concluded",
        timestamp: 2000,
        workspaceId: 2,
        sessionId: 20,
        data: { sessionId: 20, loopId: 1, turnId: 1, streamId: 1, summary: "Read SPEC.md" },
    });
    state = act1.state;
    frame = topology.project(state, 2000);
    const oscBeforeAct = harness.oscillators.length;
    audio.syncFrame(frame, act1.cues, 2000);
    assert.equal(harness.oscillators.length, oscBeforeAct + 1);
    const s2Osc = harness.oscillators.at(-1)?.osc;
    assert.equal(s2Osc?.frequency.value, timbreForWorkspace(2).baseHz);
    assert.ok((harness.filters.at(-1)?.filter.frequency.value ?? 1000) < 900, "routine activity stays < 900 Hz");

    // Immediate second activity cue on the same session within 1600ms is suppressed!
    audio.syncFrame(frame, act1.cues, 2400);
    assert.equal(harness.oscillators.length, oscBeforeAct + 1, "per-session refractory cooldown prevents chatter");

    // Satellite child activity sounds an octave above its workspace base register at satellite (x, y, z)
    const satAct = reduceWatchEnvelope(state, {
        id: 3,
        event: "stream/concluded",
        timestamp: 2500,
        workspaceId: 2,
        sessionId: 21,
        data: { sessionId: 21, loopId: 2, turnId: 1, streamId: 2, summary: "Checked SDF" },
    });
    state = satAct.state;
    frame = topology.project(state, 2500);
    audio.syncFrame(frame, satAct.cues, 2500);
    assert.equal(harness.oscillators.at(-1)?.osc.frequency.value, timbreForWorkspace(2).baseHz * 2);
    const satNode = frame.nodes.find((n) => n.id === "session:2:21");
    const satPanner = harness.panners.at(-1)?.panner;
    assert.deepEqual(
        { x: satPanner?.positionX.value, y: satPanner?.positionY.value, z: satPanner?.positionZ.value },
        satNode?.position,
    );

    // Global maxTransientVoices=2 cap drops a 3rd simultaneous activity cue
    assert.equal(audio.activeTransientCount, 2);
    audio.syncFrame(frame, [{
        kind: "activity",
        timestamp: 2510,
        workspaceId: 1,
        sessionId: 10,
        address: "left-ws#s1",
        source: "stream/concluded",
    }], 2510);
    assert.equal(audio.activeTransientCount, 2, "polyphony cap prevents N-session pileup");

    // Advance fake AudioContext past transient duration -> transients self-clean
    harness.advance(0.4);
    assert.equal(audio.activeTransientCount, 0);

    // 5. Settling the open gate immediately releases the sus4 suspension and plays upward resolution
    const settled = reduceWatchEnvelope(state, {
        id: 4,
        event: "loop/gate-settled",
        timestamp: 3000,
        workspaceId: 1,
        sessionId: 10,
        data: {
            kind: "proposal",
            sessionId: 10,
            loopId: 1,
            logEntryId: 55,
            decision: "accept",
            outcome: "applied",
        },
    });
    state = settled.state;
    frame = topology.project(state, 3000);
    audio.syncFrame(frame, settled.cues, 3000);
    assert.equal(audio.activeGateCount, 0, "gate suspension stops immediately when gate settles");
    assert.equal(audio.activeTransientCount, 1, "gate-settled plays consonant resolution motif");

    harness.advance(0.5);
    assert.equal(audio.activeTransientCount, 0);

    // 6. Failure termination (>= 400) plays low < 220 Hz fifth drop; mute silences master gain
    const failed = reduceWatchEnvelope(state, {
        id: 5,
        event: "loop/terminated",
        timestamp: 3600,
        workspaceId: 2,
        sessionId: 20,
        data: {
            sessionId: 20,
            loopId: 1,
            loopSeq: 1,
            result: { status: 500 },
            hitMaxTurns: false,
            turnIds: [1],
            attributions: [],
            terminatedAt: 3600,
            usage: { accounting: {}, curationWeight: null, curationBudget: null, contextTokens: null, contextCapacity: null, meta: {} },
        },
    });
    state = failed.state;
    frame = topology.project(state, 3600);
    audio.syncFrame(frame, failed.cues, 3600);
    assert.ok((harness.filters.at(-1)?.filter.frequency.value ?? 1000) < 220, "failure drop stays < 220 Hz");

    assert.equal(audio.toggleMuted(), true);
    assert.equal(harness.gains[0].gainNode.gain.value, 0, "master gain drops to 0 when muted");
    assert.equal(audio.toggleMuted(), false);
    assert.equal(harness.gains[0].gainNode.gain.value, 0.5, "master gain restores when unmuted");

    await audio.dispose();
});
