import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpatialAudioEngine } from "../xr/engine/audio.js";
import { createPeripheralTopology, cylindricalToCartesian } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";
import {
    cartesianToCylindrical,
    createXrControllerInput,
    pickConstellationNode,
} from "../xr/engine/xr-input.js";

/**
 * Build a column-major 4x4 pose matrix at `origin` aiming along unit `direction` (`-Z` column = `-direction`).
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, y: number, z: number }} direction
 */
function makeRayMatrix(origin, direction) {
    const len = Math.hypot(direction.x, direction.y, direction.z) || 1;
    const fx = direction.x / len;
    const fy = direction.y / len;
    const fz = direction.z / len;
    return new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        -fx, -fy, -fz, 0,
        origin.x, origin.y, origin.z, 1,
    ]);
}

test("{§xr-controller-input} cartesianToCylindrical inverts cylindricalToCartesian and ray picker prioritizes satellite -> session -> workspace", () => {
    const pos = cylindricalToCartesian(-0.72, 1.48, 1.95);
    const roundTrip = cartesianToCylindrical(pos);
    assert.ok(Math.abs(roundTrip.azimuthRad - (-0.72)) < 1e-3);
    assert.ok(Math.abs(roundTrip.elevationM - 1.48) < 1e-3);
    assert.ok(Math.abs(roundTrip.radiusM - 1.95) < 1e-3);

    const topology = createPeripheralTopology();
    const state = reduceWatchEnvelope(createWatchState(), {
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
                    gates: 0,
                    opening: "Parent",
                    reply: null,
                },
                {
                    workspaceId: 1,
                    id: 11,
                    name: "child1",
                    parentSessionId: 10,
                    parentName: "root1",
                    parentOrigin: "model",
                    kind: "work",
                    lifecycle: "running",
                    gates: 0,
                    opening: "Child",
                    reply: null,
                },
            ],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    }).state;

    // Place satellite directly along the same ray in front of workspace hub to verify tier priority
    const frame = topology.project(state, 1000);
    const sat = frame.nodes.find((n) => n.kind === "satellite");
    assert.ok(sat);
    const ray = {
        origin: { x: 0, y: sat.position.y, z: 0 },
        direction: { x: sat.position.x, y: 0, z: sat.position.z },
    };
    const normLen = Math.hypot(ray.direction.x, ray.direction.z);
    ray.direction.x /= normLen;
    ray.direction.z /= normLen;

    const hit = pickConstellationNode(ray, frame.nodes);
    assert.equal(hit?.node.id, sat.id, "smaller satellite child wins ray hit priority");
});

test("{§xr-controller-input} enforces visibilityState === visible and !source.hand, drags hubs/sessions with thumbstick depth, and edge-triggers X/A and Y/B", () => {
    const topology = createPeripheralTopology({ initialVisibility: "on" });
    const audio = createSpatialAudioEngine({ initialGain: 0.4, initialMuted: false });
    /** @type {string[]} */
    const visibilityEvents = [];
    /** @type {boolean[]} */
    const muteEvents = [];
    let layoutCommits = 0;

    const input = createXrControllerInput({
        topology,
        audio,
        onVisibilityChange: (mode) => visibilityEvents.push(mode),
        onMuteChange: (muted) => muteEvents.push(muted),
        onLayoutCommit: () => {
            layoutCommits += 1;
        },
    });

    const state = reduceWatchEnvelope(createWatchState(), {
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
                name: "s1",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "running",
                gates: 0,
                opening: "Work",
                reply: null,
            }],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    }).state;

    let worldFrame = topology.project(state, 1000);
    const hub = worldFrame.nodes.find((n) => n.kind === "workspace");
    assert.ok(hub);

    const buttons = [
        { pressed: false }, // [0] Trigger
        { pressed: false }, // [1] Squeeze
        { pressed: false }, // [2]
        { pressed: false }, // [3] Thumbstick click
        { pressed: false }, // [4] X / A
        { pressed: false }, // [5] Y / B
    ];
    const axes = [0, 0, 0, 0];
    let hapticPulses = 0;
    const raySpace = { id: "left-ray" };
    let rayMatrix = makeRayMatrix({ x: 0, y: hub.position.y, z: 0 }, {
        x: hub.position.x,
        y: 0,
        z: hub.position.z,
    });

    const physicalController = {
        handedness: "left",
        targetRayMode: "tracked-pointer",
        targetRaySpace: raySpace,
        hand: null,
        gamepad: {
            buttons,
            axes,
            hapticActuators: [{
                pulse() {
                    hapticPulses += 1;
                },
            }],
        },
    };

    const bareHandSource = {
        handedness: "right",
        targetRayMode: "tracked-pointer",
        targetRaySpace: { id: "hand-ray" },
        hand: { joints: true },
        gamepad: {
            buttons: [
                { pressed: true },
                { pressed: false },
                { pressed: false },
                { pressed: false },
                { pressed: true },
                { pressed: true },
            ],
        },
    };

    const xrFrame = {
        getPose(space) {
            if (space === raySpace) return { transform: { matrix: rayMatrix } };
            return { transform: { matrix: makeRayMatrix({ x: 0, y: 1.35, z: 0 }, { x: 0, y: 0, z: -1 }) } };
        },
    };

    // 1. Blurred session (`visible-blurred` during 2D foreground focus) + bare hand input MUST be ignored!
    buttons[4].pressed = true;
    buttons[5].pressed = true;
    const blurredRes = input.update({
        session: { visibilityState: "visible-blurred", inputSources: [physicalController, bareHandSource] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.equal(blurredRes.pointerRay, null);
    assert.equal(topology.visibilityMode, "on", "blurred session ignores button presses");
    assert.equal(audio.muted, false);
    buttons[4].pressed = false;
    buttons[5].pressed = false;

    // 2. Visible session with ONLY bare hand source -> still ignored completely!
    const handOnlyRes = input.update({
        session: { visibilityState: "visible", inputSources: [bareHandSource] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.equal(handOnlyRes.pointerRay, null);
    assert.equal(topology.visibilityMode, "on", "bare hand source never triggers controller actions");

    // 3. Hovering workspace hub with physical controller emits hover micro-haptic; pressing Trigger grabs hub
    const hoverRes = input.update({
        session: { visibilityState: "visible", inputSources: [physicalController, bareHandSource] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.equal(hoverRes.hoveredNodeId, hub.id);
    assert.equal(hapticPulses, 1);

    buttons[0].pressed = true;
    const grabStart = input.update({
        session: { visibilityState: "visible", inputSources: [physicalController] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.equal(grabStart.grabbedNodeId, hub.id);

    // Swing controller ray to right wing (+X) and push thumbstick forward (axes[3] = -0.8 -> increases radius)
    const oldSessionPos = worldFrame.nodes.find((n) => n.kind === "session")?.position;
    rayMatrix = makeRayMatrix({ x: 0, y: 1.55, z: 0 }, { x: 0.75, y: 0, z: -0.66 });
    axes[3] = -0.8;
    const dragRes = input.update({
        session: { visibilityState: "visible", inputSources: [physicalController] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.1,
    });
    assert.equal(dragRes.layoutMutated, true);
    worldFrame = topology.project(state, 1100);
    const movedHub = worldFrame.nodes.find((n) => n.kind === "workspace");
    const movedSession = worldFrame.nodes.find((n) => n.kind === "session");
    assert.ok((movedHub?.position.x ?? 0) > 0, "workspace hub dragged into right wing (+X)");
    assert.ok((movedHub?.radiusM ?? 0) > hub.radiusM, "forward thumbstick pushes orb radius outward");
    assert.notDeepEqual(movedSession?.position, oldSessionPos, "tethered session moves rigidly with dragged workspace hub");

    // Release Trigger -> commits layout once
    buttons[0].pressed = false;
    axes[3] = 0;
    input.update({
        session: { visibilityState: "visible", inputSources: [physicalController] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.equal(layoutCommits, 1);

    // 4. Edge-triggered X (buttons[4]) cycles visibility once even if held across multiple frames; Y (buttons[5]) toggles mute
    buttons[4].pressed = true;
    buttons[5].pressed = true;
    input.update({
        session: { visibilityState: "visible", inputSources: [physicalController] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    input.update({
        session: { visibilityState: "visible", inputSources: [physicalController] },
        frame: xrFrame,
        refSpace: {},
        worldFrame,
        dtSec: 0.016,
    });
    assert.deepEqual(visibilityEvents, ["passive"], "X/A held for 2 frames fires only once on rising edge");
    assert.deepEqual(muteEvents, [true], "Y/B held for 2 frames toggles mute once on rising edge");
});
