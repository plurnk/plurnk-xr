import assert from "node:assert/strict";
import { test } from "node:test";
import {
    LINE_VERTEX_FLOATS,
    ORB_INSTANCE_FLOATS,
    createConstellationAnimator,
    extractCameraBasis,
    extractListenerPose,
    multiplyMat4,
} from "../xr/engine/constellation-math.js";
import { createPeripheralTopology } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";

test("{§xr-constellation-renderer} animator smooths opacity/positions exponentially, orbits running satellites, decays failure flash, and packs GPU buffers", () => {
    const topology = createPeripheralTopology({ initialVisibility: "on" });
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
            workspaces: [{ id: 1, name: "plurnk-xr", projectRoot: "/xr", projectLabel: "plurnk-xr" }],
            sessions: [
                {
                    workspaceId: 1,
                    id: 10,
                    name: "root1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "running",
                    gates: 1,
                    reply: null,
                },
                {
                    workspaceId: 1,
                    id: 11,
                    name: "worker1",
                    parentSessionId: 10,
                    parentName: "root1",
                    parentOrigin: "model",
                    kind: "work",
                    lifecycle: "running",
                    gates: 0,
                    opening: "Build shaders",
                    reply: null,
                },
            ],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    });

    const animator = createConstellationAnimator();
    const frame = topology.project(snap.state, 1000);

    // Initial step with dtSec = 0 snaps directly to initial target opacities
    const step0 = animator.step({
        frame,
        dtSec: 0,
        timeSec: 0,
        hoveredNodeId: "session:1:10",
        pointerRay: {
            origin: { x: 0.2, y: 1.1, z: -0.1 },
            direction: { x: -0.5, y: 0.1, z: -0.86 },
            lengthM: 1.8,
            hovered: true,
        },
    });
    assert.equal(step0.orbCount, 3, "workspace hub + root session + child satellite");
    assert.equal(step0.orbData.length, 3 * ORB_INSTANCE_FLOATS);
    // 2 tether segments (hub->root, root->satellite) + 1 active pointer ray = 3 segments = 6 vertices
    assert.equal(step0.lineVertexCount, 6);
    assert.equal(step0.lineData.length, 6 * LINE_VERTEX_FLOATS);

    const satX0 = step0.orbData[2 * ORB_INSTANCE_FLOATS];
    const satY0 = step0.orbData[2 * ORB_INSTANCE_FLOATS + 1];

    // Advance time -> running satellite gently orbits and >= 400 failure cue sets failFactor
    const step1 = animator.step({
        frame,
        cues: [{
            kind: "terminated",
            timestamp: 1500,
            workspaceId: 1,
            sessionId: 10,
            address: "plurnk-xr#root1",
            status: 500,
            lifecycle: "failed",
        }],
        dtSec: 0.18,
        timeSec: 1.2,
    });
    const satX1 = step1.orbData[2 * ORB_INSTANCE_FLOATS];
    const satY1 = step1.orbData[2 * ORB_INSTANCE_FLOATS + 1];
    assert.notEqual(satX0, satX1, "running satellite orbits smoothly in tangent plane");
    assert.notEqual(satY0, satY1);
    assert.equal(step1.orbData[1 * ORB_INSTANCE_FLOATS + 10], 1, "failed session sets failFactor = 1.0");

    // Switching topology to `off` fades orbs smoothly (not instantaneously on first frame, then prunes at 0)
    topology.setVisibilityMode("off");
    const offFrame = topology.project(snap.state, 2000);
    const fading = animator.step({ frame: offFrame, dtSec: 0.09, timeSec: 1.29 });
    assert.ok(fading.orbCount > 0, "exponential smoothing fades orbs gradually instead of popping");

    let settled = fading;
    for (let i = 0; i < 30; i += 1) {
        settled = animator.step({ frame: offFrame, dtSec: 0.1, timeSec: 1.4 + i * 0.1 });
    }
    assert.equal(settled.orbCount, 0, "fully faded orbs are omitted from GPU draw buffers");
});

test("{§xr-constellation-renderer} camera basis, listener pose, and column-major matrix multiplication stay exact", () => {
    const identity = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0.25, 1.62, -0.15, 1,
    ]);
    const basis = extractCameraBasis(identity);
    assert.deepEqual(basis.right, { x: 1, y: 0, z: 0 });
    assert.deepEqual(basis.up, { x: 0, y: 1, z: 0 });

    const listener = extractListenerPose(identity);
    assert.equal(listener.position.x, Math.fround(0.25));
    assert.equal(listener.position.y, Math.fround(1.62));
    assert.equal(listener.position.z, Math.fround(-0.15));
    assert.deepEqual(listener.forward, { x: 0, y: 0, z: -1 });
    assert.deepEqual(listener.up, { x: 0, y: 1, z: 0 });

    const scale2 = new Float32Array([
        2, 0, 0, 0,
        0, 2, 0, 0,
        0, 0, 2, 0,
        0, 0, 0, 1,
    ]);
    const out = multiplyMat4(new Float32Array(16), scale2, identity);
    assert.equal(out[12], Math.fround(0.5));
    assert.equal(out[13], Math.fround(3.24));
    assert.equal(out[14], Math.fround(-0.3));
});
