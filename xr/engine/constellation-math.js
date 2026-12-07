/**
 * {§xr-constellation-renderer} Pure, GPU-free psychosensory bubble kinematics, exponential
 * smoothing (`tau = 0.18s`), running-satellite orbital motion, stereo camera-basis math,
 * and zero-GC `Float32Array` packing for instanced SDF spheres and gradient tether filaments.
 */

import { SEMANTIC_PALETTE } from "./palette.js";

/** @typedef {import("./topology.js").Vec3} Vec3 */
/** @typedef {import("./topology.js").ConstellationNode} ConstellationNode */
/** @typedef {import("./topology.js").PeripheralWorldFrame} PeripheralWorldFrame */
/** @typedef {import("./watch-store.js").SalienceCue} SalienceCue */

/**
 * @typedef {{
 *   readonly origin: Vec3,
 *   readonly direction: Vec3,
 *   readonly lengthM: number,
 *   readonly hovered: boolean,
 * }} PointerRayVisual
 */

/**
 * `[x, y, z, radius, r, g, b, opacity, pulseStrength, gateFactor, failFactor]`
 */
export const ORB_INSTANCE_FLOATS = 11;

/**
 * `[x, y, z, r, g, b, alpha]` (2 vertices = 14 floats per line segment)
 */
export const LINE_VERTEX_FLOATS = 7;

export const NODE_RADIUS_M = Object.freeze({
    workspace: 0.085,
    session: 0.052,
    satellite: 0.032,
});

const HOVER_SCALE = 1.16;
const SMOOTH_TAU_SEC = 0.18;
const FAIL_DECAY_TAU_SEC = 1.4;
const SATELLITE_ORBIT_RADIUS_M = 0.018;
const SATELLITE_ORBIT_RAD_PER_SEC = 0.65;

/**
 * Resolve base world-space sphere radius in meters for a constellation node.
 * @param {ConstellationNode["kind"]} kind
 * @returns {number}
 */
export function radiusForNodeKind(kind) {
    return kind === "workspace"
        ? NODE_RADIUS_M.workspace
        : kind === "session"
            ? NODE_RADIUS_M.session
            : NODE_RADIUS_M.satellite;
}

/**
 * Multiply two column-major 4x4 matrices (`out = a * b`).
 * @param {Float32Array} out
 * @param { ArrayLike<number> } a
 * @param { ArrayLike<number> } b
 * @returns {Float32Array}
 */
export function multiplyMat4(out, a, b) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    for (let col = 0; col < 4; col += 1) {
        const idx = col * 4;
        const b0 = b[idx];
        const b1 = b[idx + 1];
        const b2 = b[idx + 2];
        const b3 = b[idx + 3];
        out[idx] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
        out[idx + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
        out[idx + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
        out[idx + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
    }
    return out;
}

/**
 * Normalize a 3D vector with safe fallback.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {Vec3} fallback
 * @returns {Vec3}
 */
export function normalizeVec3(x, y, z, fallback) {
    const len = Math.hypot(x, y, z);
    if (len < 1e-6) return fallback;
    return { x: x / len || 0, y: y / len || 0, z: z / len || 0 };
}

/**
 * Extract unit `right` and `up` world axes from a column-major camera-to-world transform matrix.
 * @param {ArrayLike<number>} viewTransformMatrix
 * @returns {{ readonly right: Vec3, readonly up: Vec3 }}
 */
export function extractCameraBasis(viewTransformMatrix) {
    return {
        right: normalizeVec3(
            viewTransformMatrix[0],
            viewTransformMatrix[1],
            viewTransformMatrix[2],
            { x: 1, y: 0, z: 0 },
        ),
        up: normalizeVec3(
            viewTransformMatrix[4],
            viewTransformMatrix[5],
            viewTransformMatrix[6],
            { x: 0, y: 1, z: 0 },
        ),
    };
}

/**
 * Extract `{ position, forward, up }` for Web Audio `AudioListener` from an `XRViewerPose` transform matrix.
 * @param {ArrayLike<number>} viewerTransformMatrix
 * @returns {import("./audio.js").ListenerPose}
 */
export function extractListenerPose(viewerTransformMatrix) {
    return {
        position: {
            x: viewerTransformMatrix[12],
            y: viewerTransformMatrix[13],
            z: viewerTransformMatrix[14],
        },
        forward: normalizeVec3(
            -viewerTransformMatrix[8],
            -viewerTransformMatrix[9],
            -viewerTransformMatrix[10],
            { x: 0, y: 0, z: -1 },
        ),
        up: normalizeVec3(
            viewerTransformMatrix[4],
            viewerTransformMatrix[5],
            viewerTransformMatrix[6],
            { x: 0, y: 1, z: 0 },
        ),
    };
}

/**
 * {§xr-constellation-renderer} Stateful smoother and GPU buffer packer for the spatial constellation.
 */
export function createConstellationAnimator() {
    /**
     * @type {Map<string, {
     *   kind: ConstellationNode["kind"],
     *   workspaceId: number,
     *   sessionId: number | null,
     *   tetherTo: string | null,
     *   lifecycle: string,
     *   anchorX: number,
     *   anchorY: number,
     *   anchorZ: number,
     *   x: number,
     *   y: number,
     *   z: number,
     *   rgb: readonly [number, number, number],
     *   opacity: number,
     *   pulseStrength: number,
     *   gateFactor: number,
     *   failFactor: number,
     * }>}
     */
    const tracked = new Map();

    let orbCapacity = 32;
    let orbBuffer = new Float32Array(orbCapacity * ORB_INSTANCE_FLOATS);

    let lineCapacity = 64;
    let lineBuffer = new Float32Array(lineCapacity * LINE_VERTEX_FLOATS);

    /** @param {number} count */
    function ensureOrbCapacity(count) {
        if (count <= orbCapacity) return;
        while (orbCapacity < count) orbCapacity *= 2;
        orbBuffer = new Float32Array(orbCapacity * ORB_INSTANCE_FLOATS);
    }

    /** @param {number} vertexCount */
    function ensureLineCapacity(vertexCount) {
        if (vertexCount <= lineCapacity) return;
        while (lineCapacity < vertexCount) lineCapacity *= 2;
        lineBuffer = new Float32Array(lineCapacity * LINE_VERTEX_FLOATS);
    }

    /**
     * Advance smoothed constellation kinematics by `dtSec` and pack instanced orb + line buffers.
     * @param {{
     *   readonly frame: PeripheralWorldFrame,
     *   readonly cues?: readonly SalienceCue[],
     *   readonly dtSec: number,
     *   readonly timeSec: number,
     *   readonly hoveredNodeId?: string | null,
     *   readonly grabbedNodeId?: string | null,
     *   readonly pointerRay?: PointerRayVisual | null,
     * }} params
     */
    function step({
        frame,
        cues = [],
        dtSec,
        timeSec,
        hoveredNodeId = null,
        grabbedNodeId = null,
        pointerRay = null,
    }) {
        const clampedDt = Number.isFinite(dtSec) ? Math.min(0.25, Math.max(0, dtSec)) : 0.016;
        const alpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt / SMOOTH_TAU_SEC);
        const failDecay = clampedDt === 0 ? 1 : Math.exp(-clampedDt / FAIL_DECAY_TAU_SEC);

        /** @type {Set<string>} */
        const presentIds = new Set();

        for (const node of frame.nodes) {
            presentIds.add(node.id);
            const targetGate = node.gates > 0 ? 1 : 0;

            let targetX = node.position.x;
            let targetY = node.position.y;
            let targetZ = node.position.z;

            if (node.kind === "satellite" && node.lifecycle === "running" && grabbedNodeId !== node.id) {
                const phase = timeSec * SATELLITE_ORBIT_RAD_PER_SEC + (node.sessionId ?? 0) * 1.7;
                const cosAz = Math.cos(node.azimuthRad);
                const sinAz = Math.sin(node.azimuthRad);
                const dx = Math.cos(phase) * SATELLITE_ORBIT_RADIUS_M;
                const dy = Math.sin(phase) * SATELLITE_ORBIT_RADIUS_M;
                targetX += cosAz * dx;
                targetY += dy;
                targetZ += sinAz * dx;
            }

            const existing = tracked.get(node.id);
            if (!existing) {
                tracked.set(node.id, {
                    kind: node.kind,
                    workspaceId: node.workspaceId,
                    sessionId: node.sessionId,
                    tetherTo: node.tetherTo,
                    lifecycle: node.lifecycle,
                    anchorX: node.position.x,
                    anchorY: node.position.y,
                    anchorZ: node.position.z,
                    x: targetX,
                    y: targetY,
                    z: targetZ,
                    rgb: node.swatch.rgb,
                    opacity: clampedDt === 0 ? node.targetOpacity : node.targetOpacity * alpha,
                    pulseStrength: node.pulseStrength,
                    gateFactor: clampedDt === 0 ? targetGate : targetGate * alpha,
                    failFactor: 0,
                });
            } else {
                const posAlpha = grabbedNodeId === node.id ? Math.max(alpha, 0.65) : alpha;
                existing.kind = node.kind;
                existing.workspaceId = node.workspaceId;
                existing.sessionId = node.sessionId;
                existing.tetherTo = node.tetherTo;
                existing.lifecycle = node.lifecycle;
                existing.rgb = node.swatch.rgb;
                existing.anchorX += (node.position.x - existing.anchorX) * posAlpha;
                existing.anchorY += (node.position.y - existing.anchorY) * posAlpha;
                existing.anchorZ += (node.position.z - existing.anchorZ) * posAlpha;
                existing.x += (targetX - existing.x) * posAlpha;
                existing.y += (targetY - existing.y) * posAlpha;
                existing.z += (targetZ - existing.z) * posAlpha;
                existing.opacity += (node.targetOpacity - existing.opacity) * alpha;
                existing.pulseStrength = node.pulseStrength;
                existing.gateFactor += (targetGate - existing.gateFactor) * alpha;
                existing.failFactor *= failDecay;
            }
        }

        for (const cue of cues) {
            if (cue.kind === "terminated" && cue.status >= 400 && cue.status !== 499) {
                const sessEntry = tracked.get(`session:${cue.workspaceId}:${cue.sessionId}`);
                if (sessEntry) sessEntry.failFactor = 1;
                const wsEntry = tracked.get(`workspace:${cue.workspaceId}`);
                if (wsEntry) wsEntry.failFactor = Math.max(wsEntry.failFactor, 0.6);
            }
        }

        for (const [id, entry] of tracked) {
            if (!presentIds.has(id)) {
                entry.opacity += (0 - entry.opacity) * alpha;
                entry.gateFactor *= 1 - alpha;
                entry.failFactor *= failDecay;
                if (entry.opacity < 0.004) {
                    tracked.delete(id);
                }
            }
        }

        // Pack visible orbs
        /** @type {Array<[string, NonNullable<ReturnType<typeof tracked.get>>]>} */
        const visibleEntries = [];
        for (const [id, entry] of tracked) {
            if (entry.opacity > 0.004) {
                visibleEntries.push([id, entry]);
            }
        }

        ensureOrbCapacity(visibleEntries.length);
        let orbOffset = 0;
        for (const [id, entry] of visibleEntries) {
            const highlighted = id === hoveredNodeId || id === grabbedNodeId;
            const radius = radiusForNodeKind(entry.kind) * (highlighted ? HOVER_SCALE : 1);
            orbBuffer[orbOffset] = entry.x;
            orbBuffer[orbOffset + 1] = entry.y;
            orbBuffer[orbOffset + 2] = entry.z;
            orbBuffer[orbOffset + 3] = radius;
            orbBuffer[orbOffset + 4] = entry.rgb[0];
            orbBuffer[orbOffset + 5] = entry.rgb[1];
            orbBuffer[orbOffset + 6] = entry.rgb[2];
            orbBuffer[orbOffset + 7] = Math.min(1, highlighted ? Math.max(entry.opacity, 0.92) : entry.opacity);
            orbBuffer[orbOffset + 8] = highlighted ? Math.max(entry.pulseStrength, 0.35) : entry.pulseStrength;
            orbBuffer[orbOffset + 9] = entry.gateFactor;
            orbBuffer[orbOffset + 10] = entry.failFactor;
            orbOffset += ORB_INSTANCE_FLOATS;
        }

        // Pack gradient tether segments + optional active controller aiming ray
        const maxSegments = visibleEntries.length + (pointerRay ? 1 : 0);
        ensureLineCapacity(maxSegments * 2);
        let lineVertexCount = 0;
        let lineOffset = 0;
        const gateRgb = SEMANTIC_PALETTE.gate.rgb;

        for (const [, child] of visibleEntries) {
            if (child.tetherTo === null) continue;
            const parent = tracked.get(child.tetherTo);
            if (!parent || parent.opacity <= 0.004) continue;

            const parentAlpha = Math.min(parent.opacity, child.opacity) * 0.36;
            const childAlpha = Math.min(parent.opacity, child.opacity) * 0.58;
            const cr = child.rgb[0] + (gateRgb[0] - child.rgb[0]) * child.gateFactor * 0.65;
            const cg = child.rgb[1] + (gateRgb[1] - child.rgb[1]) * child.gateFactor * 0.65;
            const cb = child.rgb[2] + (gateRgb[2] - child.rgb[2]) * child.gateFactor * 0.65;

            lineBuffer[lineOffset] = parent.x;
            lineBuffer[lineOffset + 1] = parent.y;
            lineBuffer[lineOffset + 2] = parent.z;
            lineBuffer[lineOffset + 3] = parent.rgb[0];
            lineBuffer[lineOffset + 4] = parent.rgb[1];
            lineBuffer[lineOffset + 5] = parent.rgb[2];
            lineBuffer[lineOffset + 6] = parentAlpha;

            lineBuffer[lineOffset + 7] = child.x;
            lineBuffer[lineOffset + 8] = child.y;
            lineBuffer[lineOffset + 9] = child.z;
            lineBuffer[lineOffset + 10] = cr;
            lineBuffer[lineOffset + 11] = cg;
            lineBuffer[lineOffset + 12] = cb;
            lineBuffer[lineOffset + 13] = childAlpha;

            lineOffset += LINE_VERTEX_FLOATS * 2;
            lineVertexCount += 2;
        }

        if (pointerRay) {
            const { origin, direction, lengthM, hovered } = pointerRay;
            const tipX = origin.x + direction.x * lengthM;
            const tipY = origin.y + direction.y * lengthM;
            const tipZ = origin.z + direction.z * lengthM;
            const rayR = hovered ? 0.45 : 0.65;
            const rayG = hovered ? 0.95 : 0.82;
            const rayB = hovered ? 0.55 : 0.78;

            lineBuffer[lineOffset] = origin.x;
            lineBuffer[lineOffset + 1] = origin.y;
            lineBuffer[lineOffset + 2] = origin.z;
            lineBuffer[lineOffset + 3] = rayR;
            lineBuffer[lineOffset + 4] = rayG;
            lineBuffer[lineOffset + 5] = rayB;
            lineBuffer[lineOffset + 6] = hovered ? 0.42 : 0.22;

            lineBuffer[lineOffset + 7] = tipX;
            lineBuffer[lineOffset + 8] = tipY;
            lineBuffer[lineOffset + 9] = tipZ;
            lineBuffer[lineOffset + 10] = rayR;
            lineBuffer[lineOffset + 11] = rayG;
            lineBuffer[lineOffset + 12] = rayB;
            lineBuffer[lineOffset + 13] = hovered ? 0.78 : 0.0;

            lineVertexCount += 2;
        }

        return {
            orbCount: visibleEntries.length,
            orbData: orbBuffer.subarray(0, visibleEntries.length * ORB_INSTANCE_FLOATS),
            lineVertexCount,
            lineData: lineBuffer.subarray(0, lineVertexCount * LINE_VERTEX_FLOATS),
            nodeAnchors: /** @type {ReadonlyMap<string, { readonly kind: ConstellationNode["kind"], readonly anchorX: number, readonly anchorY: number, readonly anchorZ: number }>} */ (
                tracked
            ),
        };
    }

    function reset() {
        tracked.clear();
    }

    return {
        step,
        reset,
    };
}
