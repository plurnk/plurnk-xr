import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpatialAudioEngine } from "../xr/engine/audio.js";
import { createPeripheralTopology } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";
import { createXrControllerInput } from "../xr/engine/xr-input.js";
import { createXrConstellationRenderer } from "../xr/engine/xr-renderer.js";

/**
 * Create a lightweight WebGL2 mock recording clear colors, resource lifecycles, and draw calls.
 */
function createFakeWebGl2() {
    /** @type {Array<[number, number, number, number]>} */
    const clears = [];
    /** @type {object[]} */
    const createdPrograms = [];
    /** @type {object[]} */
    const deletedPrograms = [];
    /** @type {object[]} */
    const createdVaos = [];
    /** @type {object[]} */
    const deletedVaos = [];
    /** @type {object[]} */
    const createdBuffers = [];
    /** @type {object[]} */
    const deletedBuffers = [];
    /** @type {object[]} */
    const createdTextures = [];
    /** @type {object[]} */
    const deletedTextures = [];
    /** @type {number[]} */
    const calloutOpacities = [];
    /** @type {Array<[number, number, number]>} */
    const calloutCenters = [];

    let instancedDraws = 0;
    let lineDraws = 0;
    let calloutDraws = 0;
    let texImageUploads = 0;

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
        TEXTURE_2D: 0x0de1,
        TEXTURE0: 0x84c0,
        RGBA: 0x1908,
        UNSIGNED_BYTE: 0x1401,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        LINEAR: 0x2601,
        CLAMP_TO_EDGE: 0x812f,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        async makeXRCompatible() {},
        createShader: () => ({}),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => true,
        getShaderInfoLog: () => "",
        deleteShader() {},
        createProgram: () => {
            const p = {};
            createdPrograms.push(p);
            return p;
        },
        attachShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        getProgramInfoLog: () => "",
        deleteProgram(p) {
            deletedPrograms.push(p);
        },
        createVertexArray: () => {
            const vao = {};
            createdVaos.push(vao);
            return vao;
        },
        deleteVertexArray(vao) {
            deletedVaos.push(vao);
        },
        bindVertexArray() {},
        createBuffer: () => {
            const buf = {};
            createdBuffers.push(buf);
            return buf;
        },
        deleteBuffer(buf) {
            deletedBuffers.push(buf);
        },
        bindBuffer() {},
        bufferData() {},
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        vertexAttribDivisor() {},
        createTexture: () => {
            const tex = {};
            createdTextures.push(tex);
            return tex;
        },
        deleteTexture(tex) {
            deletedTextures.push(tex);
        },
        activeTexture() {},
        bindTexture() {},
        texParameteri() {},
        pixelStorei() {},
        texImage2D() {
            texImageUploads += 1;
        },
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
        uniform3f(loc, x, y, z) {
            if (loc && /** @type {{ name?: string }} */ (loc).name === "u_center") {
                calloutCenters.push([x, y, z]);
            }
        },
        uniform2f() {},
        uniform1i() {},
        uniform1f(loc, val) {
            if (loc && /** @type {{ name?: string }} */ (loc).name === "u_opacity") {
                calloutOpacities.push(val);
            }
        },
        drawArrays(mode, _first, count) {
            if (count <= 0) return;
            if (mode === 0x0001) {
                lineDraws += 1;
            } else if (mode === 0x0005) {
                calloutDraws += 1;
            }
        },
        drawArraysInstanced(_mode, _first, _count, instanceCount) {
            if (instanceCount > 0) instancedDraws += 1;
        },
    }));

    return {
        gl,
        clears,
        createdPrograms,
        deletedPrograms,
        createdVaos,
        deletedVaos,
        createdBuffers,
        deletedBuffers,
        createdTextures,
        deletedTextures,
        calloutOpacities,
        calloutCenters,
        get instancedDraws() {
            return instancedDraws;
        },
        get lineDraws() {
            return lineDraws;
        },
        get calloutDraws() {
            return calloutDraws;
        },
        get texImageUploads() {
            return texImageUploads;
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

test("{§xr-constellation-renderer} {§xr-world-callouts} renderer uploads OffscreenCanvas callout cards, fades transient replies over calloutMs while keeping gates pinned outside +-28 deg, and deletes all GPU resources on dispose()", async () => {
    const fakeGl = createFakeWebGl2();
    const calloutMs = 8000;
    const topology = createPeripheralTopology({ calloutMs, initialVisibility: "on" });
    const audio = createSpatialAudioEngine({ createAudioContext: () => null });
    const controllerInput = createXrControllerInput({ topology, audio });

    /** @type {string[]} */
    const rasterizedTexts = [];
    const createCalloutSurface = () => ({
        canvas: { width: 512, height: 128 },
        ctx: {
            fillStyle: "#000",
            strokeStyle: "#000",
            lineWidth: 1,
            font: "16px monospace",
            textBaseline: "middle",
            textAlign: "left",
            clearRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            quadraticCurveTo() {},
            closePath() {},
            fill() {},
            stroke() {},
            fillText(text) {
                rasterizedTexts.push(text);
            },
            measureText(text) {
                return { width: text.length * 9 };
            },
        },
    });

    let clockMs = 10_000;
    let state = reduceWatchEnvelope(createWatchState(), {
        id: 1,
        event: "notifications/snapshot",
        timestamp: clockMs,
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
            proposals: [{
                logEntryId: 99,
                sessionId: 10,
                session: "s1",
                loopId: 1,
                turnId: 1,
                coordinate: "1/1/1",
                op: "sh",
                target: { scheme: "sh", authority: null, pathname: null },
                body: "",
                attrs: {},
                owner: "client",
                disposition: { decision: "review" },
                subject: { type: "command", command: "npm publish", cwd: "/xr" },
            }],
            interactions: [],
            omitted: 0,
        },
    }).state;

    // Enqueue a live session/replied transient callout at t = 10_000
    const replyOut = reduceWatchEnvelope(state, {
        id: 2,
        event: "session/replied",
        timestamp: clockMs,
        workspaceId: 1,
        sessionId: 10,
        data: {
            sessionId: 10,
            loopId: 1,
            loopSeq: 1,
            reply: {
                id: 5,
                coordinate: "1/1/2",
                completion: 200,
                at: clockMs,
                excerpt: "Shaders verified green",
                continued: false,
            },
        },
    });
    state = replyOut.state;
    topology.ingestCues(replyOut.cues, clockMs);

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

    const renderer = createXrConstellationRenderer({
        xr: xrSystem,
        audio,
        controllerInput,
        calloutMs,
        now: () => clockMs,
        getWorldFrame: (nowMs) => topology.project(state, nowMs),
        createGlContext: () => fakeGl.gl,
        createCalloutSurface,
        createXrLayer: () => ({
            framebuffer: null,
            getViewport: () => ({ x: 0, y: 0, width: 1024, height: 1024 }),
        }),
    });

    const identity = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 1.6, 0, 1,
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

    assert.equal(await renderer.enterSession("immersive-ar"), true);
    assert.ok(scheduledFrame);

    // Frame 1 at t = 10_000: uploads 2 callout textures (pinned gate + transient reply) & draws 4 stereo quads (2 cards x 2 eyes)
    scheduledFrame(16, stereoFrame);
    assert.equal(fakeGl.texImageUploads, 2, "uploads 1 texture for pinned gate + 1 texture for transient reply");
    assert.equal(fakeGl.calloutDraws, 4, "2 callout cards drawn across 2 stereo views");
    assert.ok(rasterizedTexts.includes("plurnk-xr#s1"));
    assert.ok(rasterizedTexts.includes("sh: npm publish"));
    assert.ok(rasterizedTexts.includes("Shaders verified green"));

    for (const [cx, , cz] of fakeGl.calloutCenters) {
        const azDeg = (Math.atan2(cx, -cz) * 180) / Math.PI;
        assert.ok(Math.abs(azDeg) > 28, `callout quad center (${azDeg.toFixed(1)}°) stays outside ±28° corridor`);
    }

    // Frame 2 at t = 15_500 (inside transient fade window): zero new texture uploads (LRU hit!), transient opacity < 1 while gate === 1
    fakeGl.calloutOpacities.length = 0;
    clockMs = 15_500;
    scheduledFrame(32, stereoFrame);
    assert.equal(fakeGl.texImageUploads, 2, "cached textures reused across stereo frames with zero re-uploads");
    assert.equal(fakeGl.calloutDraws, 8);
    assert.ok(fakeGl.calloutOpacities.some((op) => op === 1), "pinned gate stays at opacity 1.0");
    assert.ok(fakeGl.calloutOpacities.some((op) => op > 0 && op < 1), "transient reply fades smoothly before TTL");

    // Frame 3 at t = 19_000 (past 8000ms TTL): transient reply expired, pinned gate still renders (2 stereo draws)
    fakeGl.calloutOpacities.length = 0;
    clockMs = 19_000;
    scheduledFrame(48, stereoFrame);
    assert.equal(fakeGl.calloutDraws, 10, "only pinned gate continues drawing across 2 stereo views");
    assert.deepEqual(fakeGl.calloutOpacities, [1, 1]);

    // Frame 4 after loop/gate-settled: pinned gate clears immediately
    state = reduceWatchEnvelope(state, {
        id: 3,
        event: "loop/gate-settled",
        timestamp: 19_500,
        workspaceId: 1,
        sessionId: 10,
        data: {
            sessionId: 10,
            kind: "proposal",
            logEntryId: 99,
            decision: "accept",
        },
    }).state;
    clockMs = 19_500;
    scheduledFrame(64, stereoFrame);
    assert.equal(fakeGl.calloutDraws, 10, "settled gate stops rendering callout quads immediately");

    // Dispose cleans up every shader program (3), VAO (3), VBO (4), and cached texture (2)
    await renderer.dispose();
    assert.equal(fakeGl.createdPrograms.length, 3);
    assert.equal(fakeGl.deletedPrograms.length, 3, "orb, line, and callout programs deleted");
    assert.equal(fakeGl.createdVaos.length, 3);
    assert.equal(fakeGl.deletedVaos.length, 3, "orb, line, and callout VAOs deleted");
    assert.equal(fakeGl.createdBuffers.length, 4);
    assert.equal(fakeGl.deletedBuffers.length, 4, "orbQuad, orbInstance, line, and calloutQuad VBOs deleted");
    assert.equal(fakeGl.createdTextures.length, 2);
    assert.equal(fakeGl.deletedTextures.length, 2, "all cached callout textures deleted");

    // Headless runtime without OffscreenCanvas gracefully skips callout textures while drawing orbs & tethers
    const headlessGl = createFakeWebGl2();
    const headlessRenderer = createXrConstellationRenderer({
        xr: xrSystem,
        audio,
        controllerInput,
        calloutMs,
        now: () => clockMs,
        getWorldFrame: (nowMs) => topology.project(replyOut.state, nowMs),
        createGlContext: () => headlessGl.gl,
        createXrLayer: () => ({
            framebuffer: null,
            getViewport: () => ({ x: 0, y: 0, width: 1024, height: 1024 }),
        }),
    });
    assert.equal(await headlessRenderer.enterSession("immersive-ar"), true);
    scheduledFrame?.(80, stereoFrame);
    assert.equal(headlessGl.instancedDraws, 2, "orbs still render in stereo without OffscreenCanvas");
    assert.equal(headlessGl.calloutDraws, 0, "callout quads gracefully skipped without OffscreenCanvas");
    await headlessRenderer.dispose();
    await audio.dispose();
});
