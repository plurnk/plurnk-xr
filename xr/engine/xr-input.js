/**
 * {§xr-controller-input} Physical `xr-standard` tracked-pointer controller ray picking,
 * workspace/session grab-and-drag with thumbstick depth adjustment, and edge-triggered
 * `X`/`A` (`buttons[4]`, visibility `on | passive | off`) + `Y`/`B` (`buttons[5]`, audio mute) toggles.
 *
 * Strictly ignores input whenever `session.visibilityState !== "visible"`,
 * `source.targetRayMode !== "tracked-pointer"`, or `Boolean(source.hand)` so Seamless Multitasking
 * background focus and bare hand gestures never misfire.
 */

import { normalizeVec3, radiusForNodeKind } from "./constellation-math.js";

/** @typedef {import("./topology.js").Vec3} Vec3 */
/** @typedef {import("./topology.js").ConstellationNode} ConstellationNode */
/** @typedef {import("./topology.js").PeripheralWorldFrame} PeripheralWorldFrame */
/** @typedef {import("./constellation-math.js").PointerRayVisual} PointerRayVisual */

/**
 * @typedef {{
 *   readonly pressed: boolean,
 * }} XrGamepadButtonLike
 */

/**
 * @typedef {{
 *   pulse?: (value: number, durationMs: number) => unknown,
 * }} XrHapticActuatorLike
 */

/**
 * @typedef {{
 *   readonly buttons?: readonly XrGamepadButtonLike[],
 *   readonly axes?: readonly number[],
 *   readonly hapticActuators?: readonly XrHapticActuatorLike[],
 * }} XrGamepadLike
 */

/**
 * @typedef {{
 *   readonly handedness?: string,
 *   readonly targetRayMode?: string,
 *   readonly targetRaySpace?: unknown,
 *   readonly hand?: unknown,
 *   readonly gamepad?: XrGamepadLike | null,
 * }} XrInputSourceLike
 */

/**
 * @typedef {{
 *   readonly transform: {
 *     readonly matrix: ArrayLike<number>,
 *   },
 * }} XrPoseLike
 */

/**
 * @typedef {{
 *   getPose: (space: unknown, baseSpace: unknown) => XrPoseLike | null | undefined,
 * }} XrFrameLike
 */

/**
 * @typedef {{
 *   readonly visibilityState?: "visible" | "visible-blurred" | "hidden" | string,
 *   readonly inputSources?: Iterable<XrInputSourceLike>,
 * }} XrSessionInputLike
 */

const MIN_RADIUS_M = 0.9;
const MAX_RADIUS_M = 3.2;
const MIN_ELEVATION_M = 0.35;
const MAX_ELEVATION_M = 2.65;
const HIT_FORGIVENESS = 1.65;
const MIN_HIT_RADIUS_M = 0.055;
const THUMBSTICK_DEADZONE = 0.18;
const THUMBSTICK_DEPTH_SPEED_M_PER_SEC = 1.35;
const DEFAULT_RAY_LENGTH_M = 1.85;

/** @param {number} value @param {number} min @param {number} max */
const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);

/**
 * Wrap an angle in radians into `[-PI, +PI]`.
 * @param {number} rad
 */
export function wrapRadians(rad) {
    let a = rad % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
}

/**
 * {§xr-controller-input} Inverse of `cylindricalToCartesian`: convert world `(x, y, z)` meters
 * (`-Z` forward, `+X` right, `+Y` up) into bounded `(azimuthRad, elevationM, radiusM)`.
 * @param {Vec3} point
 */
export function cartesianToCylindrical(point) {
    const horizontalRadius = Math.hypot(point.x, point.z);
    const radiusM = clamp(horizontalRadius, MIN_RADIUS_M, MAX_RADIUS_M);
    const azimuthRad = horizontalRadius < 1e-5 ? 0 : Math.atan2(point.x, -point.z);
    const elevationM = clamp(point.y, MIN_ELEVATION_M, MAX_ELEVATION_M);
    return {
        azimuthRad,
        elevationM,
        radiusM,
    };
}

/**
 * Extract world-space ray `{ origin, direction }` from an `XRInputSource` `targetRaySpace` matrix.
 * @param {ArrayLike<number>} m
 * @returns {{ readonly origin: Vec3, readonly direction: Vec3 }}
 */
export function extractRayFromMatrix(m) {
    return {
        origin: { x: m[12], y: m[13], z: m[14] },
        direction: normalizeVec3(-m[8], -m[9], -m[10], { x: 0, y: 0, z: -1 }),
    };
}

/** @param {ConstellationNode["kind"]} kind */
function hitPriorityTier(kind) {
    return kind === "satellite" ? 0 : kind === "session" ? 1 : 2;
}

/**
 * {§xr-controller-input} Intersect a controller ray against visible constellation orbs with
 * `satellite -> session -> workspace` priority so small tethered children remain easy to pluck.
 * @param {{ readonly origin: Vec3, readonly direction: Vec3 }} ray
 * @param {readonly ConstellationNode[]} nodes
 * @returns {{ readonly node: ConstellationNode, readonly distanceM: number } | null}
 */
export function pickConstellationNode(ray, nodes) {
    const { origin, direction } = ray;
    /** @type {{ node: ConstellationNode, distanceM: number, tier: number } | null} */
    let best = null;

    for (const node of nodes) {
        if (node.targetOpacity <= 0.01) continue;
        const hitRadius = Math.max(MIN_HIT_RADIUS_M, radiusForNodeKind(node.kind) * HIT_FORGIVENESS);
        const ocx = origin.x - node.position.x;
        const ocy = origin.y - node.position.y;
        const ocz = origin.z - node.position.z;
        const b = ocx * direction.x + ocy * direction.y + ocz * direction.z;
        const c = ocx * ocx + ocy * ocy + ocz * ocz - hitRadius * hitRadius;
        const disc = b * b - c;
        if (disc < 0) continue;
        const sqrtDisc = Math.sqrt(disc);
        const tNear = -b - sqrtDisc;
        const tFar = -b + sqrtDisc;
        const surfaceDist = tNear >= 0.05 ? tNear : tFar >= 0.05 ? tFar : -1;
        if (surfaceDist < 0.05 || surfaceDist > 5.0) continue;
        // Project to the orb's center plane (-b) so grabbing never jumps closer by hitRadius!
        const distanceM = Math.max(0.05, -b);

        const tier = hitPriorityTier(node.kind);
        if (
            best === null
            || tier < best.tier
            || (tier === best.tier && distanceM < best.distanceM)
        ) {
            best = { node, distanceM, tier };
        }
    }

    return best ? { node: best.node, distanceM: best.distanceM } : null;
}

/**
 * @param {XrInputSourceLike} source
 * @param {number} strength
 * @param {number} durationMs
 */
function pulseHaptic(source, strength, durationMs) {
    try {
        const res = source.gamepad?.hapticActuators?.[0]?.pulse?.(strength, durationMs);
        if (res && typeof (/** @type {{ catch?: unknown }} */ (res)).catch === "function") {
            /** @type {Promise<unknown>} */ (res).catch(() => {});
        }
    } catch {
        // Ignore unsupported haptic actuators.
    }
}

/**
 * {§xr-controller-input} Create the stateful WebXR `tracked-pointer` controller manipulator.
 * @param {{
 *   readonly topology: ReturnType<typeof import("./topology.js").createPeripheralTopology>,
 *   readonly audio: ReturnType<typeof import("./audio.js").createSpatialAudioEngine>,
 *   readonly onVisibilityChange?: (mode: import("./topology.js").VisibilityMode) => void,
 *   readonly onMuteChange?: (muted: boolean) => void,
 *   readonly onLayoutCommit?: () => void,
 * }} deps
 */
export function createXrControllerInput({
    topology,
    audio,
    onVisibilityChange,
    onMuteChange,
    onLayoutCommit,
}) {
    /**
     * @type {WeakMap<object, {
     *   trigger: boolean,
     *   primaryFace: boolean,
     *   secondaryFace: boolean,
     * }>}
     */
    const prevButtonsBySource = new WeakMap();

    /**
     * @type {{
     *   source: XrInputSourceLike,
     *   nodeId: string,
     *   kind: ConstellationNode["kind"],
     *   workspaceName: string,
     *   address: string,
     *   tetherTo: string | null,
     *   grabDistanceM: number,
     * } | null}
     */
    let activeGrab = null;
    /** @type {string | null} */
    let hoveredNodeId = null;

    function resetState() {
        if (activeGrab !== null) {
            activeGrab = null;
            onLayoutCommit?.();
        }
        hoveredNodeId = null;
    }

    /**
     * Poll physical controllers for one WebXR animation frame.
     * @param {{
     *   readonly session: XrSessionInputLike,
     *   readonly frame: XrFrameLike,
     *   readonly refSpace: unknown,
     *   readonly worldFrame: PeripheralWorldFrame,
     *   readonly dtSec: number,
     * }} stepInput
     * @returns {{
     *   readonly layoutMutated: boolean,
     *   readonly visibilityMutated: boolean,
     *   readonly hoveredNodeId: string | null,
     *   readonly grabbedNodeId: string | null,
     *   readonly pointerRay: PointerRayVisual | null,
     * }}
     */
    function update({ session, frame, refSpace, worldFrame, dtSec }) {
        if (session.visibilityState !== "visible") {
            resetState();
            return {
                layoutMutated: false,
                visibilityMutated: false,
                hoveredNodeId: null,
                grabbedNodeId: null,
                pointerRay: null,
            };
        }

        const clampedDt = Number.isFinite(dtSec) ? Math.min(0.1, Math.max(0, dtSec)) : 0.016;
        let layoutMutated = false;
        let visibilityMutated = false;

        /** @type {Array<{ source: XrInputSourceLike, ray: { origin: Vec3, direction: Vec3 } }>} */
        const eligibleSources = [];
        for (const source of session.inputSources ?? []) {
            if (source.targetRayMode !== "tracked-pointer" || Boolean(source.hand)) {
                continue;
            }
            const prev = prevButtonsBySource.get(source) ?? {
                trigger: false,
                primaryFace: false,
                secondaryFace: false,
            };
            const buttons = source.gamepad?.buttons ?? [];
            const triggerNow = Boolean(buttons[0]?.pressed);
            const primaryFaceNow = Boolean(buttons[4]?.pressed);
            const secondaryFaceNow = Boolean(buttons[5]?.pressed);

            // Edge-triggered X / A (buttons[4]): cycle on -> passive -> off -> on
            if (primaryFaceNow && !prev.primaryFace) {
                const nextMode = topology.cycleVisibilityMode();
                visibilityMutated = true;
                pulseHaptic(source, 0.2, 12);
                onVisibilityChange?.(nextMode);
            }

            // Edge-triggered Y / B (buttons[5]): toggle master audio mute
            if (secondaryFaceNow && !prev.secondaryFace) {
                const nextMuted = audio.toggleMuted();
                pulseHaptic(source, 0.2, 12);
                onMuteChange?.(nextMuted);
            }

            const pose = source.targetRaySpace ? frame.getPose(source.targetRaySpace, refSpace) : null;
            if (pose?.transform?.matrix) {
                eligibleSources.push({
                    source,
                    ray: extractRayFromMatrix(pose.transform.matrix),
                });
            }

            // Handle active grab release if owned by this controller
            if (activeGrab && activeGrab.source === source && !triggerNow) {
                activeGrab = null;
                onLayoutCommit?.();
            }

            prevButtonsBySource.set(source, {
                trigger: triggerNow,
                primaryFace: primaryFaceNow,
                secondaryFace: secondaryFaceNow,
            });
        }

        // If the grabbing controller vanished from inputSources, commit and clear grab
        if (activeGrab && !eligibleSources.some((entry) => entry.source === activeGrab?.source)) {
            activeGrab = null;
            onLayoutCommit?.();
        }

        // Update in-flight drag if active
        if (activeGrab) {
            const owner = eligibleSources.find((entry) => entry.source === activeGrab?.source);
            if (owner) {
                const thumbY = owner.source.gamepad?.axes?.[3] ?? 0;
                if (Math.abs(thumbY) > THUMBSTICK_DEADZONE) {
                    activeGrab.grabDistanceM = clamp(
                        activeGrab.grabDistanceM - thumbY * THUMBSTICK_DEPTH_SPEED_M_PER_SEC * clampedDt,
                        MIN_RADIUS_M,
                        MAX_RADIUS_M,
                    );
                }
                const targetPoint = {
                    x: owner.ray.origin.x + owner.ray.direction.x * activeGrab.grabDistanceM,
                    y: owner.ray.origin.y + owner.ray.direction.y * activeGrab.grabDistanceM,
                    z: owner.ray.origin.z + owner.ray.direction.z * activeGrab.grabDistanceM,
                };
                const cyl = cartesianToCylindrical(targetPoint);

                if (activeGrab.kind === "workspace") {
                    topology.setWorkspaceAnchor(activeGrab.workspaceName, cyl);
                    layoutMutated = true;
                } else {
                    const parentNode = activeGrab.tetherTo
                        ? worldFrame.nodes.find((n) => n.id === activeGrab?.tetherTo)
                        : undefined;
                    if (parentNode) {
                        topology.setSessionOffset(activeGrab.address, {
                            dAzimuthRad: wrapRadians(cyl.azimuthRad - parentNode.azimuthRad),
                            dElevationM: cyl.elevationM - parentNode.elevationM,
                            dRadiusM: cyl.radiusM - parentNode.radiusM,
                        });
                        layoutMutated = true;
                    }
                }

                hoveredNodeId = activeGrab.nodeId;
                return {
                    layoutMutated,
                    visibilityMutated,
                    hoveredNodeId,
                    grabbedNodeId: activeGrab.nodeId,
                    pointerRay: {
                        origin: owner.ray.origin,
                        direction: owner.ray.direction,
                        lengthM: activeGrab.grabDistanceM,
                        hovered: true,
                    },
                };
            }
        }

        // Otherwise ray-pick across eligible physical controllers
        /** @type {{ source: XrInputSourceLike, ray: { origin: Vec3, direction: Vec3 }, hit: { node: ConstellationNode, distanceM: number } | null } | null} */
        let bestCandidate = null;
        for (const entry of eligibleSources) {
            const hit = pickConstellationNode(entry.ray, worldFrame.nodes);
            if (
                bestCandidate === null
                || (hit !== null && bestCandidate.hit === null)
                || (hit !== null && bestCandidate.hit !== null && hit.distanceM < bestCandidate.hit.distanceM)
            ) {
                bestCandidate = { source: entry.source, ray: entry.ray, hit };
            }
        }

        if (!bestCandidate) {
            hoveredNodeId = null;
            return {
                layoutMutated,
                visibilityMutated,
                hoveredNodeId: null,
                grabbedNodeId: null,
                pointerRay: null,
            };
        }

        const nextHoverId = bestCandidate.hit?.node.id ?? null;
        if (nextHoverId !== null && nextHoverId !== hoveredNodeId) {
            pulseHaptic(bestCandidate.source, 0.16, 10);
        }
        hoveredNodeId = nextHoverId;

        // Check if trigger just pressed on a hovered node to initiate grab
        const triggerPressed = Boolean(bestCandidate.source.gamepad?.buttons?.[0]?.pressed);
        if (triggerPressed && bestCandidate.hit !== null) {
            const target = bestCandidate.hit.node;
            activeGrab = {
                source: bestCandidate.source,
                nodeId: target.id,
                kind: target.kind,
                workspaceName: target.workspaceName,
                address: target.address,
                tetherTo: target.tetherTo,
                grabDistanceM: clamp(bestCandidate.hit.distanceM, MIN_RADIUS_M, MAX_RADIUS_M),
            };
            pulseHaptic(bestCandidate.source, 0.28, 16);
        }

        return {
            layoutMutated,
            visibilityMutated,
            hoveredNodeId,
            grabbedNodeId: activeGrab?.nodeId ?? null,
            pointerRay: {
                origin: bestCandidate.ray.origin,
                direction: bestCandidate.ray.direction,
                lengthM: bestCandidate.hit?.distanceM ?? DEFAULT_RAY_LENGTH_M,
                hovered: bestCandidate.hit !== null,
            },
        };
    }

    return {
        update,
        reset: resetState,
    };
}
