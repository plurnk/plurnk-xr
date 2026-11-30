import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpatialAudioEngine } from "../xr/engine/audio.js";
import { createPeripheralTopology } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";
import { createXrControllerInput } from "../xr/engine/xr-input.js";
import { createXrConstellationRenderer } from "../xr/engine/xr-renderer.js";

/**
 * Create a lightweight WebGL2 mock recording clear colors and draw calls.
 */
function createFakeWebGl2() {
    /** @type {Array<[number, number, number, number]>} */
    const clears = [];
    let instancedDraws = 0;
    let lineDraws = 0;

    const gl = /** @type {WebGL2RenderingContext} */ (/** @type {unknown} */ ({
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        ARRAY_BUFFER: 0x8892,
        STATIC_DRAW: 0x88e4,
        DYNAMIC_DRAW: 0x88e8,
        FLOAT: 0x1406,
        FRAMEBUFFER: 0x8d40,
        COLOR_BUFFER_BIT: 0x4000,
        DEPTH_BUFFER_BIT: 0x0100,
        BLEND: 0x0be2,
        ONE: 1,
        ONE_MINUS_SRC_ALPHA: 0x0303,
        DEPTH_TEST: 0x0b71,
        LINES: 0x0001,
        TRIANGLE_STRIP: 0x0005,
        async makeXRCompatible() {},
        createShader: () => ({}),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => true,
        getShaderInfoLog: () => "",
        deleteShader() {},
        createProgram: () => ({}),
        attachShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        getProgramInfoLog: () => "",
        deleteProgram() {},
        createVertexArray: () => ({}),
        bindVertexArray() {},
        createBuffer: () => ({}),
        bindBuffer() {},
        bufferData() {},
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        vertexAttribDivisor() {},
        getUniformLocation: (_prog, name) => ({ name }),
        bindFramebuffer() {},
        clearColor(r, g, b, a) {
            clears.push([r, g, b, a]);
        },
        clear() {},
        enable() {},
        blendFunc() {},
        depthMask() {},
        viewport() {},
        useProgram() {},
        uniformMatrix4fv() {},
        uniform3f() {},
        uniform1f() {},
        drawArrays(_mode, _first, count) {
            if (count > 0) lineDraws += 1;
        },
        drawArraysInstanced(_mode, _first, _count, instanceCount) {
            if (instanceCount > 0) instancedDraws += 1;
        },
    }));

    return {
        gl,
        clears,
        get instancedDraws() {
            return instancedDraws;
        },
        get lineDraws() {
            return lineDraws;
        },
    };
}

test("{§xr-constellation-renderer} XR renderer drives stereo views, clears transparent alpha in AR vs dark horizon in VR, and syncs head listener pose", async () => {
    const fakeGl = createFakeWebGl2();
    const topology = createPeripheralTopology();
    let listenerY = 0;

    const audio = createSpatialAudioEngine({
        createAudioContext: () => ({
            state: "running",
            currentTime: 0,
            destination: {},
            listener: {
                setPosition(_x, y) {
                    listenerY = y;
                },
                setOrientation() {},
            },
            createGain: () => ({
                gain: {
                    value: 1,
                    setValueAtTime() {},
                    linearRampToValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
                disconnect() {},
            }),
            createOscillator: () => ({
                type: "sine",
                frequency: {
                    value: 220,
                    setValueAtTime() {},
                    linearRampToValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                onended: null,
                connect() {},
                disconnect() {},
                start() {},
                stop() {},
            }),
            createBiquadFilter: () => ({
                type: "lowpass",
                frequency: {
                    value: 700,
                    setValueAtTime() {},
                    linearRampToValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                Q: {
                    value: 0.7,
                    setValueAtTime() {},
                    linearRampToValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
                disconnect() {},
            }),
            createPanner: () => ({
                panningModel: "HRTF",
                distanceModel: "inverse",
                refDistance: 1,
                maxDistance: 12,
                rolloffFactor: 1,
                coneInnerAngle: 360,
                coneOuterAngle: 360,
                coneOuterGain: 1,
                connect() {},
                disconnect() {},
                setPosition() {},
            }),
            async resume() {},
            async close() {},
        }),
    });
    await audio.unlock();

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
            workspaces: [{ id: 1, name: "plurnk-xr", projectRoot: "/xr", projectLabel: "plurnk-xr" }],
            sessions: [{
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
            }],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    }).state;

    /** @type {((timeMs: number, frame: import("../xr/engine/xr-renderer.js").XrRenderFrameLike) => void) | null} */
    let scheduledFrame = null;
    /** @type {Array<string | null>} */
    const modeTransitions = [];

    const xrSystem = {
        async requestSession() {
            const session = {
                visibilityState: "visible",
                inputSources: [],
                /** @type {(() => void) | null} */
                onend: null,
                renderState: /** @type {{ baseLayer?: import("../xr/engine/xr-renderer.js").XrWebGlLayerLike }} */ ({}),
                updateRenderState({ baseLayer }) {
                    session.renderState = { baseLayer };
                },
                async requestReferenceSpace() {
                    return { kind: "local-floor" };
                },
                requestAnimationFrame(cb) {
                    scheduledFrame = cb;
                    return 1;
                },
                cancelAnimationFrame() {},
                async end() {
                    session.onend?.();
                },
            };
            return session;
        },
    };

    const controllerInput = createXrControllerInput({ topology, audio });
    const renderer = createXrConstellationRenderer({
        xr: xrSystem,
        audio,
        controllerInput,
        getWorldFrame: (nowMs) => topology.project(state, nowMs),
        createGlContext: () => fakeGl.gl,
        createXrLayer: () => ({
            framebuffer: null,
            getViewport: () => ({ x: 0, y: 0, width: 1024, height: 1024 }),
        }),
        onSessionModeChange: (m) => modeTransitions.push(m),
    });

    const identity = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 1.64, 0, 1,
    ]);
    const stereoFrame = {
        getPose: () => null,
        getViewerPose: () => ({
            transform: { matrix: identity },
            views: [
                { transform: { matrix: identity, inverse: { matrix: identity } }, projectionMatrix: identity },
                { transform: { matrix: identity, inverse: { matrix: identity } }, projectionMatrix: identity },
            ],
        }),
    };

    // 1. Enter AR -> clears rgba(0,0,0,0) and draws 2 stereo eye views
    assert.equal(await renderer.enterSession("immersive-ar"), true);
    assert.equal(renderer.activeMode, "immersive-ar");
    assert.ok(scheduledFrame);
    scheduledFrame(16, stereoFrame);

    assert.deepEqual(fakeGl.clears[0], [0, 0, 0, 0], "immersive-ar clears transparent alpha for passthrough");
    assert.equal(fakeGl.instancedDraws, 2, "stereo left + right instanced orb draws");
    assert.equal(fakeGl.lineDraws, 2, "stereo left + right tether draws");
    assert.equal(Math.round(listenerY * 100) / 100, 1.64, "XRViewerPose updates Web Audio listener height");

    // 2. Switch to VR -> exits AR cleanly and clears dark horizon (#050807)
    assert.equal(await renderer.enterSession("immersive-vr"), true);
    assert.equal(renderer.activeMode, "immersive-vr");
    scheduledFrame?.(32, stereoFrame);
    assert.equal(fakeGl.clears.at(-1)?.[3], 1, "immersive-vr clears opaque dark horizon");

    await renderer.dispose();
    assert.equal(renderer.activeMode, null);
    assert.deepEqual(modeTransitions, ["immersive-ar", null, "immersive-vr", null]);
    await audio.dispose();
});

test("{§xr-constellation-renderer} local reference-space fallback shifts origin by -1.35m via getOffsetReferenceSpace", async () => {
    const fakeGl = createFakeWebGl2();
    const topology = createPeripheralTopology();
    const audio = createSpatialAudioEngine({ createAudioContext: () => null });
    const controllerInput = createXrControllerInput({ topology, audio });

    /** @type {string[]} */
    const requestedSpaces = [];
    /** @type {Array<{ readonly x: number, readonly y: number, readonly z: number }>} */
    const rigidTransformInputs = [];
    /** @type {unknown[]} */
    const offsetArguments = [];
    /** @type {unknown[]} */
    const viewerPoseRefSpaces = [];

    const syntheticFloorSpace = { kind: "synthetic-local-floor" };
    /** @type {((timeMs: number, frame: import("../xr/engine/xr-renderer.js").XrRenderFrameLike) => void) | null} */
    let scheduledFrame = null;

    const xrSystem = {
        async requestSession() {
            const session = {
                visibilityState: "visible",
                inputSources: [],
                /** @type {(() => void) | null} */
                onend: null,
                renderState: /** @type {{ baseLayer?: import("../xr/engine/xr-renderer.js").XrWebGlLayerLike }} */ ({}),
                updateRenderState({ baseLayer }) {
                    session.renderState = { baseLayer };
                },
                /** @param {"local-floor" | "local"} type */
                async requestReferenceSpace(type) {
                    requestedSpaces.push(type);
                    if (type === "local-floor") {
                        throw new Error("NotSupportedError: local-floor unavailable");
                    }
                    return {
                        kind: "local",
                        /** @param {unknown} offset */
                        getOffsetReferenceSpace(offset) {
                            offsetArguments.push(offset);
                            return syntheticFloorSpace;
                        },
                    };
                },
                requestAnimationFrame(cb) {
                    scheduledFrame = cb;
                    return 1;
                },
                cancelAnimationFrame() {},
                async end() {
                    session.onend?.();
                },
            };
            return session;
        },
    };

    const renderer = createXrConstellationRenderer({
        xr: xrSystem,
        audio,
        controllerInput,
        getWorldFrame: (nowMs) => topology.project(createWatchState(), nowMs),
        createGlContext: () => fakeGl.gl,
        createXrLayer: () => ({
            framebuffer: null,
            getViewport: () => ({ x: 0, y: 0, width: 512, height: 512 }),
        }),
        createRigidTransform: (pos) => {
            rigidTransformInputs.push(pos);
            return { position: pos };
        },
    });

    assert.equal(await renderer.enterSession("immersive-ar"), true);
    assert.deepEqual(requestedSpaces, ["local-floor", "local"]);
    assert.deepEqual(rigidTransformInputs, [{ x: 0, y: -1.35, z: 0 }]);
    assert.deepEqual(offsetArguments, [{ position: { x: 0, y: -1.35, z: 0 } }]);

    assert.ok(scheduledFrame);
    scheduledFrame(16, {
        getPose: () => null,
        getViewerPose: (refSpace) => {
            viewerPoseRefSpaces.push(refSpace);
            return null;
        },
    });
    assert.deepEqual(viewerPoseRefSpaces, [syntheticFloorSpace]);

    await renderer.dispose();
    await audio.dispose();
});
