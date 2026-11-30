/**
 * {§xr-constellation-renderer} Direct WebXR + WebGL2 stereo renderer driving instanced
 * SDF sphere billboards and gradient tether filaments with zero third-party 3D libraries.
 */

import {
    LINE_VERTEX_FLOATS,
    ORB_INSTANCE_FLOATS,
    createConstellationAnimator,
    extractCameraBasis,
    extractListenerPose,
    multiplyMat4,
} from "./constellation-math.js";
import { SEMANTIC_PALETTE } from "./palette.js";
import { DEFAULT_HUB_ELEVATION_M } from "./topology.js";

/** @typedef {import("./topology.js").PeripheralWorldFrame} PeripheralWorldFrame */
/** @typedef {import("./watch-store.js").SalienceCue} SalienceCue */
/** @typedef {import("./posture.js").XrSystemLike} XrSystemLike */

/**
 * @typedef {{
 *   readonly transform: {
 *     readonly matrix: Float32Array,
 *     readonly inverse: { readonly matrix: Float32Array },
 *   },
 *   readonly projectionMatrix: Float32Array,
 * }} XrViewLike
 */

/**
 * @typedef {{
 *   readonly transform: { readonly matrix: Float32Array },
 *   readonly views: readonly XrViewLike[],
 * }} XrViewerPoseLike
 */

/**
 * @typedef {{
 *   readonly framebuffer: WebGLFramebuffer | null,
 *   getViewport: (view: XrViewLike) => { x: number, y: number, width: number, height: number } | null | undefined,
 * }} XrWebGlLayerLike
 */

/**
 * @typedef {import("./xr-input.js").XrFrameLike & {
 *   getViewerPose: (refSpace: unknown) => XrViewerPoseLike | null | undefined,
 * }} XrRenderFrameLike
 */

/**
 * @typedef {import("./xr-input.js").XrSessionInputLike & {
 *   onend: (() => void) | null,
 *   renderState?: { readonly baseLayer?: XrWebGlLayerLike | null },
 *   updateRenderState: (state: { readonly baseLayer: XrWebGlLayerLike }) => void,
 *   requestReferenceSpace: (type: "local-floor" | "local") => Promise<unknown>,
 *   requestAnimationFrame: (cb: (timeMs: number, frame: XrRenderFrameLike) => void) => number,
 *   cancelAnimationFrame?: (handle: number) => void,
 *   end: () => Promise<void>,
 * }} XrRenderSessionLike
 */

const ORB_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 i_sphere;
layout(location = 2) in vec4 i_color;
layout(location = 3) in vec3 i_salience;

uniform mat4 u_viewProj;
uniform vec3 u_camRight;
uniform vec3 u_camUp;

out vec2 v_uv;
out vec4 v_color;
out vec3 v_salience;

void main() {
    v_uv = a_quad;
    v_color = i_color;
    v_salience = i_salience;
    vec3 worldPos = i_sphere.xyz + (u_camRight * a_quad.x + u_camUp * a_quad.y) * i_sphere.w;
    gl_Position = u_viewProj * vec4(worldPos, 1.0);
}
`;

const ORB_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;
in vec3 v_salience;

uniform float u_timeSec;
uniform vec3 u_gateRgb;
uniform vec3 u_failRgb;

out vec4 fragColor;

void main() {
    float d = length(v_uv);
    if (d > 1.35) discard;

    float pulse = v_salience.x;
    float gate = v_salience.y;
    float fail = v_salience.z;

    vec3 baseCol = mix(v_color.rgb, u_gateRgb, gate * 0.65);
    baseCol = mix(baseCol, u_failRgb, fail * 0.85);

    float alpha = 0.0;
    vec3 rgb = baseCol;

    if (d <= 1.0) {
        float z = sqrt(max(0.0, 1.0 - d * d));
        float fresnel = pow(1.0 - z, 2.3);
        vec3 normal = normalize(vec3(v_uv * 0.92, z));
        float keyLight = max(0.0, dot(normal, normalize(vec3(-0.32, 0.58, 0.75))));
        float spec = pow(keyLight, 14.0) * 0.38;
        rgb = baseCol * (0.42 + 0.52 * keyLight) + baseCol * fresnel * 0.75 + vec3(spec);
        alpha = (0.34 + 0.62 * fresnel + 0.14 * z) * v_color.a;
    } else {
        float haloFalloff = exp(-(d - 1.0) * 8.5);
        float gateBreath = 0.55 + 0.45 * sin(u_timeSec * 3.14159);
        float haloBoost = 0.22 + gate * 0.62 * gateBreath + pulse * 0.35 + fail * 0.45;
        rgb = mix(baseCol, u_gateRgb, gate * 0.8);
        alpha = haloFalloff * haloBoost * v_color.a;
    }

    if (pulse > 0.01) {
        float ringRadius = mix(0.24, 1.26, 1.0 - pulse);
        float ring = exp(-abs(d - ringRadius) * 18.0) * pulse;
        rgb += baseCol * ring * 0.85;
        alpha = min(1.0, alpha + ring * 0.55 * v_color.a);
    }

    alpha = clamp(alpha, 0.0, 1.0);
    fragColor = vec4(rgb * alpha, alpha);
}
`;

const LINE_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec4 a_color;

uniform mat4 u_viewProj;

out vec4 v_color;

void main() {
    v_color = a_color;
    gl_Position = u_viewProj * vec4(a_pos, 1.0);
}
`;

const LINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec4 v_color;
out vec4 fragColor;

void main() {
    float a = clamp(v_color.a, 0.0, 1.0);
    fragColor = vec4(v_color.rgb * a, a);
}
`;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {number} type
 * @param {string} source
 */
function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Failed to allocate WebGL2 shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(shader) ?? "unknown shader compile error";
        gl.deleteShader(shader);
        throw new Error(`XR shader compilation failed: ${info}`);
    }
    return shader;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {string} vsSource
 * @param {string} fsSource
 */
function linkProgram(gl, vsSource, fsSource) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        throw new Error("Failed to allocate WebGL2 program.");
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const info = gl.getProgramInfoLog(program) ?? "unknown program link error";
        gl.deleteProgram(program);
        throw new Error(`XR program link failed: ${info}`);
    }
    return program;
}

/** @returns {WebGL2RenderingContext | null} */
function defaultCreateGlContext() {
    if (typeof OffscreenCanvas === "function") {
        const surface = new OffscreenCanvas(2, 2);
        return /** @type {WebGL2RenderingContext | null} */ (surface.getContext("webgl2", {
            alpha: true,
            antialias: true,
            depth: true,
            premultipliedAlpha: true,
            powerPreference: "low-power",
            xrCompatible: true,
        }));
    }
    return null;
}

/**
 * @typedef {{
 *   getOffsetReferenceSpace?: (originOffset: unknown) => unknown,
 * }} XrReferenceSpaceLike
 */

/**
 * @param {{ readonly x: number, readonly y: number, readonly z: number }} position
 * @returns {unknown}
 */
function defaultCreateRigidTransform(position) {
    const host = /** @type {{ XRRigidTransform?: new (pos: { x: number, y: number, z: number }) => unknown }} */ (
        globalThis
    );
    if (typeof host.XRRigidTransform !== "function") return null;
    return new host.XRRigidTransform(position);
}

/**
 * @param {XrRenderSessionLike} session
 * @param {WebGL2RenderingContext} gl
 * @returns {XrWebGlLayerLike}
 */
function defaultCreateXrLayer(session, gl) {
    const host = /** @type {{ XRWebGLLayer?: new (s: unknown, g: unknown, opts?: { alpha?: boolean }) => XrWebGlLayerLike }} */ (
        globalThis
    );
    if (typeof host.XRWebGLLayer !== "function") {
        throw new Error("XRWebGLLayer is unavailable in this runtime.");
    }
    return new host.XRWebGLLayer(session, gl, { alpha: true });
}

/**
 * {§xr-constellation-renderer} Create the direct WebXR + WebGL2 constellation session driver.
 * @param {{
 *   readonly xr?: XrSystemLike | null,
 *   readonly audio: ReturnType<typeof import("./audio.js").createSpatialAudioEngine>,
 *   readonly controllerInput: ReturnType<typeof import("./xr-input.js").createXrControllerInput>,
 *   readonly getWorldFrame: (nowMs: number) => PeripheralWorldFrame,
 *   readonly createGlContext?: () => WebGL2RenderingContext | null,
 *   readonly createXrLayer?: (session: XrRenderSessionLike, gl: WebGL2RenderingContext) => XrWebGlLayerLike,
 *   readonly createRigidTransform?: (position: { readonly x: number, readonly y: number, readonly z: number }) => unknown,
 *   readonly onSessionModeChange?: (mode: "immersive-ar" | "immersive-vr" | null) => void,
 * }} deps
 */
export function createXrConstellationRenderer({
    xr = null,
    audio,
    controllerInput,
    getWorldFrame,
    createGlContext = defaultCreateGlContext,
    createXrLayer = defaultCreateXrLayer,
    createRigidTransform = defaultCreateRigidTransform,
    onSessionModeChange,
}) {
    const animator = createConstellationAnimator();
    const viewProj = new Float32Array(16);

    /** @type {SalienceCue[]} */
    let pendingCues = [];
    /** @type {XrRenderSessionLike | null} */
    let activeSession = null;
    /** @type {"immersive-ar" | "immersive-vr" | null} */
    let activeMode = null;
    let rafHandle = 0;
    let entering = false;
    let disposed = false;

    /**
     * @type {{
     *   readonly gl: WebGL2RenderingContext,
     *   readonly orbProgram: WebGLProgram,
     *   readonly orbVao: WebGLVertexArrayObject | null,
     *   readonly orbInstanceBuf: WebGLBuffer | null,
     *   readonly orbUniforms: {
     *     readonly viewProj: WebGLUniformLocation | null,
     *     readonly camRight: WebGLUniformLocation | null,
     *     readonly camUp: WebGLUniformLocation | null,
     *     readonly timeSec: WebGLUniformLocation | null,
     *     readonly gateRgb: WebGLUniformLocation | null,
     *     readonly failRgb: WebGLUniformLocation | null,
     *   },
     *   readonly lineProgram: WebGLProgram,
     *   readonly lineVao: WebGLVertexArrayObject | null,
     *   readonly lineBuf: WebGLBuffer | null,
     *   readonly lineViewProj: WebGLUniformLocation | null,
     * } | null}
     */
    let gpu = null;

    function ensureGpu() {
        if (gpu !== null) return gpu;
        const gl = createGlContext();
        if (!gl) return null;

        const orbProgram = linkProgram(gl, ORB_VERTEX_SHADER, ORB_FRAGMENT_SHADER);
        const lineProgram = linkProgram(gl, LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER);

        // Quad triangle strip covering [-1.35, 1.35]^2 so outer SDF halo never clips cleanly
        const quadVertices = new Float32Array([
            -1.35, -1.35,
            1.35, -1.35,
            -1.35, 1.35,
            1.35, 1.35,
        ]);

        const orbVao = gl.createVertexArray();
        const quadBuf = gl.createBuffer();
        const orbInstanceBuf = gl.createBuffer();

        gl.bindVertexArray(orbVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, quadVertices, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

        const orbStride = ORB_INSTANCE_FLOATS * 4;
        gl.bindBuffer(gl.ARRAY_BUFFER, orbInstanceBuf);
        gl.bufferData(gl.ARRAY_BUFFER, orbStride * 32, gl.DYNAMIC_DRAW);

        // location 1: i_sphere (vec4: x, y, z, radius)
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, orbStride, 0);
        gl.vertexAttribDivisor(1, 1);

        // location 2: i_color (vec4: r, g, b, opacity)
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, orbStride, 16);
        gl.vertexAttribDivisor(2, 1);

        // location 3: i_salience (vec3: pulse, gate, fail)
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 3, gl.FLOAT, false, orbStride, 32);
        gl.vertexAttribDivisor(3, 1);

        const lineVao = gl.createVertexArray();
        const lineBuf = gl.createBuffer();
        const lineStride = LINE_VERTEX_FLOATS * 4;

        gl.bindVertexArray(lineVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, lineStride * 64, gl.DYNAMIC_DRAW);

        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, lineStride, 0);

        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, lineStride, 12);

        gl.bindVertexArray(null);

        gpu = {
            gl,
            orbProgram,
            orbVao,
            orbInstanceBuf,
            orbUniforms: {
                viewProj: gl.getUniformLocation(orbProgram, "u_viewProj"),
                camRight: gl.getUniformLocation(orbProgram, "u_camRight"),
                camUp: gl.getUniformLocation(orbProgram, "u_camUp"),
                timeSec: gl.getUniformLocation(orbProgram, "u_timeSec"),
                gateRgb: gl.getUniformLocation(orbProgram, "u_gateRgb"),
                failRgb: gl.getUniformLocation(orbProgram, "u_failRgb"),
            },
            lineProgram,
            lineVao,
            lineBuf,
            lineViewProj: gl.getUniformLocation(lineProgram, "u_viewProj"),
        };
        return gpu;
    }

    /**
     * Queue live `SalienceCue`s for failure-flash rendering on the next XR frame.
     * @param {readonly SalienceCue[]} cues
     */
    function notifyCues(cues) {
        if (!activeSession || cues.length === 0) return;
        for (const cue of cues) {
            pendingCues.push(cue);
        }
    }

    /**
     * Enter `immersive-ar` or `immersive-vr` on the headset.
     * @param {"immersive-ar" | "immersive-vr"} mode
     * @returns {Promise<boolean>}
     */
    async function enterSession(mode) {
        if (disposed || entering || !xr || typeof xr.requestSession !== "function") {
            return false;
        }
        if (activeSession) {
            if (activeMode === mode) return true;
            await exitSession();
        }

        const readyGpu = ensureGpu();
        if (!readyGpu) return false;

        entering = true;
        try {
            const compatGl = /** @type {WebGL2RenderingContext & { makeXRCompatible?: () => Promise<void> }} */ (
                readyGpu.gl
            );
            if (typeof compatGl.makeXRCompatible === "function") {
                await compatGl.makeXRCompatible();
            }

            const rawSession = /** @type {XrRenderSessionLike} */ (
                await xr.requestSession(mode, {
                    optionalFeatures: ["local-floor", "bounded-floor"],
                })
            );
            const layer = createXrLayer(rawSession, readyGpu.gl);
            rawSession.updateRenderState({ baseLayer: layer });
            const refSpace = await rawSession
                .requestReferenceSpace("local-floor")
                .catch(async () => {
                    const localSpace = /** @type {XrReferenceSpaceLike | null | undefined} */ (
                        await rawSession.requestReferenceSpace("local")
                    );
                    const floorOffset = createRigidTransform({
                        x: 0,
                        y: -DEFAULT_HUB_ELEVATION_M,
                        z: 0,
                    });
                    if (
                        floorOffset !== null
                        && floorOffset !== undefined
                        && localSpace !== null
                        && typeof localSpace === "object"
                        && typeof localSpace.getOffsetReferenceSpace === "function"
                    ) {
                        return localSpace.getOffsetReferenceSpace(floorOffset);
                    }
                    return localSpace;
                });

            activeSession = rawSession;
            activeMode = mode;
            pendingCues = [];
            animator.reset();
            controllerInput.reset();
            onSessionModeChange?.(mode);

            let prevTimeMs = -1;

            const cleanupEndedSession = () => {
                if (activeSession !== rawSession) return;
                activeSession = null;
                activeMode = null;
                rafHandle = 0;
                pendingCues = [];
                controllerInput.reset();
                onSessionModeChange?.(null);
            };
            rawSession.onend = cleanupEndedSession;

            /**
             * @param {number} timeMs
             * @param {XrRenderFrameLike} xrFrame
             */
            const onFrame = (timeMs, xrFrame) => {
                if (activeSession !== rawSession || disposed) return;
                rafHandle = rawSession.requestAnimationFrame(onFrame);

                const dtSec = prevTimeMs < 0 ? 0 : Math.min(0.25, Math.max(0, (timeMs - prevTimeMs) / 1000));
                prevTimeMs = timeMs;
                const nowMs = Date.now();

                let worldFrame = getWorldFrame(nowMs);
                const inputStep = controllerInput.update({
                    session: rawSession,
                    frame: xrFrame,
                    refSpace,
                    worldFrame,
                    dtSec,
                });
                if (inputStep.layoutMutated || inputStep.visibilityMutated) {
                    worldFrame = getWorldFrame(nowMs);
                    audio.syncFrame(worldFrame, [], nowMs);
                }

                const viewerPose = xrFrame.getViewerPose(refSpace);
                if (!viewerPose) return;

                audio.setListenerPose(extractListenerPose(viewerPose.transform.matrix));

                const cuesForStep = pendingCues;
                pendingCues = [];
                const packed = animator.step({
                    frame: worldFrame,
                    cues: cuesForStep,
                    dtSec,
                    timeSec: timeMs / 1000,
                    hoveredNodeId: inputStep.hoveredNodeId,
                    grabbedNodeId: inputStep.grabbedNodeId,
                    pointerRay: inputStep.pointerRay,
                });

                const { gl } = readyGpu;
                const activeLayer = rawSession.renderState?.baseLayer ?? layer;
                gl.bindFramebuffer(gl.FRAMEBUFFER, activeLayer.framebuffer);

                if (mode === "immersive-ar") {
                    gl.clearColor(0, 0, 0, 0);
                } else {
                    gl.clearColor(0.02, 0.031, 0.027, 1);
                }
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

                if (packed.orbCount === 0 && packed.lineVertexCount === 0) return;

                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                gl.enable(gl.DEPTH_TEST);
                gl.depthMask(false);

                if (packed.lineVertexCount > 0) {
                    gl.bindBuffer(gl.ARRAY_BUFFER, readyGpu.lineBuf);
                    gl.bufferData(gl.ARRAY_BUFFER, packed.lineData, gl.DYNAMIC_DRAW);
                }
                if (packed.orbCount > 0) {
                    gl.bindBuffer(gl.ARRAY_BUFFER, readyGpu.orbInstanceBuf);
                    gl.bufferData(gl.ARRAY_BUFFER, packed.orbData, gl.DYNAMIC_DRAW);
                }

                const gateRgb = SEMANTIC_PALETTE.gate.rgb;
                const failRgb = SEMANTIC_PALETTE.failed.rgb;

                for (const view of viewerPose.views) {
                    const vp = activeLayer.getViewport(view);
                    if (!vp) continue;
                    gl.viewport(vp.x, vp.y, vp.width, vp.height);
                    multiplyMat4(viewProj, view.projectionMatrix, view.transform.inverse.matrix);

                    if (packed.lineVertexCount > 0) {
                        gl.useProgram(readyGpu.lineProgram);
                        gl.uniformMatrix4fv(readyGpu.lineViewProj, false, viewProj);
                        gl.bindVertexArray(readyGpu.lineVao);
                        gl.drawArrays(gl.LINES, 0, packed.lineVertexCount);
                    }

                    if (packed.orbCount > 0) {
                        const basis = extractCameraBasis(view.transform.matrix);
                        gl.useProgram(readyGpu.orbProgram);
                        gl.uniformMatrix4fv(readyGpu.orbUniforms.viewProj, false, viewProj);
                        gl.uniform3f(readyGpu.orbUniforms.camRight, basis.right.x, basis.right.y, basis.right.z);
                        gl.uniform3f(readyGpu.orbUniforms.camUp, basis.up.x, basis.up.y, basis.up.z);
                        gl.uniform1f(readyGpu.orbUniforms.timeSec, timeMs / 1000);
                        gl.uniform3f(readyGpu.orbUniforms.gateRgb, gateRgb[0], gateRgb[1], gateRgb[2]);
                        gl.uniform3f(readyGpu.orbUniforms.failRgb, failRgb[0], failRgb[1], failRgb[2]);
                        gl.bindVertexArray(readyGpu.orbVao);
                        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, packed.orbCount);
                    }
                }

                gl.bindVertexArray(null);
                gl.depthMask(true);
            };

            rafHandle = rawSession.requestAnimationFrame(onFrame);
            return true;
        } catch {
            return false;
        } finally {
            entering = false;
        }
    }

    async function exitSession() {
        const closing = activeSession;
        if (!closing) return;
        if (rafHandle) {
            closing.cancelAnimationFrame?.(rafHandle);
            rafHandle = 0;
        }
        activeSession = null;
        activeMode = null;
        controllerInput.reset();
        onSessionModeChange?.(null);
        await closing.end().catch(() => {});
    }

    async function dispose() {
        disposed = true;
        await exitSession();
    }

    return {
        get activeMode() {
            return activeMode;
        },
        notifyCues,
        enterSession,
        exitSession,
        dispose,
    };
}
