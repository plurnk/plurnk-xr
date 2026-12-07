/**
 * {§xr-world-callouts} Pure, DOM-free, OTM-free OffscreenCanvas Pop-Up Video callout
 * rasterizer, bounded LRU WebGL2 texture cache, TTL fade envelope, and ±28° foreground-corridor-safe
 * world-space billboard layout.
 */

import { NODE_RADIUS_M, normalizeVec3, radiusForNodeKind } from "./constellation-math.js";

/** @typedef {import("./topology.js").Vec3} Vec3 */
/** @typedef {import("./topology.js").ConstellationNode} ConstellationNode */
/** @typedef {import("./topology.js").SpatialCallout} SpatialCallout */

/**
 * @typedef {{
 *   fillStyle: string,
 *   strokeStyle: string,
 *   lineWidth: number,
 *   font: string,
 *   textBaseline: string,
 *   textAlign: string,
 *   clearRect: (x: number, y: number, w: number, h: number) => void,
 *   beginPath: () => void,
 *   moveTo: (x: number, y: number) => void,
 *   lineTo: (x: number, y: number) => void,
 *   quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => void,
 *   closePath: () => void,
 *   fill: () => void,
 *   stroke: () => void,
 *   fillText: (text: string, x: number, y: number, maxWidth?: number) => void,
 *   measureText?: (text: string) => { readonly width: number },
 * }} CalloutCanvasContext2DLike
 */

/**
 * @typedef {{
 *   readonly canvas: unknown,
 *   readonly ctx: CalloutCanvasContext2DLike,
 * }} CalloutCanvasSurface
 */

/**
 * @typedef {{
 *   readonly badge: string,
 *   readonly address: string,
 *   readonly summary: string,
 *   readonly signature: string,
 * }} FormattedCalloutCopy
 */

/**
 * @typedef {{
 *   readonly callout: SpatialCallout,
 *   readonly center: Vec3,
 *   readonly right: Vec3,
 *   readonly up: Vec3,
 *   readonly widthM: number,
 *   readonly heightM: number,
 *   readonly opacity: number,
 *   readonly azimuthRad: number,
 *   readonly innerEdgeAzimuthRad: number,
 *   readonly distanceSq: number,
 * }} CalloutQuadPlacement
 */

export const CALLOUT_CANVAS_WIDTH_PX = 512;
export const CALLOUT_CANVAS_HEIGHT_PX = 128;
export const CALLOUT_WIDTH_M = 0.44;
export const CALLOUT_HEIGHT_M = 0.11;
export const CALLOUT_CORRIDOR_DEG = 28;
export const CALLOUT_CORRIDOR_MARGIN_DEG = 1.5;
export const DEFAULT_MAX_CALLOUT_TEXTURES = 16;
export const MAX_CALLOUT_ADDRESS_CHARS = 34;
export const MAX_CALLOUT_SUMMARY_CHARS = 48;

const DEG_TO_RAD = Math.PI / 180;
const CALLOUT_HOLD_FRACTION = 0.35;
const OUTWARD_NUDGE_M = 0.055;
const VERTICAL_CLEARANCE_M = 0.032;
const STACK_GAP_M = 0.022;
const MIN_CALLOUT_RADIUS_M = 0.9;

const GL_TEXTURE_2D = 0x0de1;
const GL_RGBA = 0x1908;
const GL_UNSIGNED_BYTE = 0x1401;
const GL_TEXTURE_MAG_FILTER = 0x2800;
const GL_TEXTURE_MIN_FILTER = 0x2801;
const GL_TEXTURE_WRAP_S = 0x2802;
const GL_TEXTURE_WRAP_T = 0x2803;
const GL_LINEAR = 0x2601;
const GL_CLAMP_TO_EDGE = 0x812f;
const GL_UNPACK_PREMULTIPLY_ALPHA_WEBGL = 0x9241;

/** @param {number} v */
const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** @param {number} n */
const round4 = (n) => Math.round(n * 10_000) / 10_000;

/**
 * Collapse newlines, tabs, and repeated spaces into a clean single line.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeCalloutLine(raw) {
    return String(raw ?? "").replace(/\s+/gu, " ").trim();
}

/**
 * Truncate a string by Unicode code points without splitting surrogate pairs.
 * @param {string} text
 * @param {number} maxChars
 * @returns {string}
 */
export function truncateCodePoints(text, maxChars) {
    const budget = Math.max(1, Math.trunc(maxChars));
    const cps = Array.from(text);
    if (cps.length <= budget) return text;
    if (budget <= 1) return "\u2026";
    return `${cps.slice(0, budget - 1).join("").trimEnd()}\u2026`;
}

/**
 * {§xr-world-callouts} Truncate a canonical `<workspace>#<session>` address while preserving
 * both workspace identity, the `#` delimiter, and the target session identifier.
 * @param {string} rawAddress
 * @param {number} [maxChars]
 * @returns {string}
 */
export function truncateCalloutAddress(rawAddress, maxChars = MAX_CALLOUT_ADDRESS_CHARS) {
    const clean = normalizeCalloutLine(rawAddress);
    if (clean === "") return "plurnk";
    const budget = Math.max(1, Math.trunc(maxChars));
    const cps = Array.from(clean);
    if (cps.length <= budget) return clean;

    const hashIndex = clean.indexOf("#");
    if (hashIndex <= 0 || hashIndex >= clean.length - 1 || budget < 7) {
        return truncateCodePoints(clean, budget);
    }

    const ws = clean.slice(0, hashIndex);
    const sess = clean.slice(hashIndex + 1);
    const wsCps = Array.from(ws);
    const sessCps = Array.from(sess);
    const avail = budget - 1;
    const minWs = Math.max(3, Math.floor(avail * 0.42));
    const minSess = Math.max(3, avail - minWs);

    if (sessCps.length <= minSess) {
        return `${truncateCodePoints(ws, avail - sessCps.length)}#${sess}`;
    }
    if (wsCps.length <= minWs) {
        return `${ws}#${truncateCodePoints(sess, avail - wsCps.length)}`;
    }
    return `${truncateCodePoints(ws, minWs)}#${truncateCodePoints(sess, minSess)}`;
}

/**
 * {§xr-world-callouts} Truncate a single-line callout summary cleanly to `maxChars` code points.
 * @param {string} rawText
 * @param {number} [maxChars]
 * @returns {string}
 */
export function truncateCalloutSummary(rawText, maxChars = MAX_CALLOUT_SUMMARY_CHARS) {
    const clean = normalizeCalloutLine(rawText);
    if (clean === "") return "";
    return truncateCodePoints(clean, maxChars);
}

/**
 * Short uppercase pill label for a `SpatialCallout` tone.
 * @param {SpatialCallout["tone"]} tone
 * @returns {string}
 */
export function badgeForCalloutTone(tone) {
    switch (tone) {
        case "gate":
            return "GATE";
        case "reply":
            return "REPLY";
        case "completed":
            return "DONE";
        case "failed":
            return "FAIL";
        default:
            return "WARN";
    }
}

/**
 * {§xr-world-callouts} Format `<workspace>#<session>`, summary, and cache content signature for a callout.
 * @param {Pick<SpatialCallout, "tone" | "pinned" | "address" | "text" | "swatch">} callout
 * @param {{
 *   readonly maxAddressChars?: number,
 *   readonly maxSummaryChars?: number,
 * }} [options]
 * @returns {FormattedCalloutCopy}
 */
export function formatCalloutCopy(callout, {
    maxAddressChars = MAX_CALLOUT_ADDRESS_CHARS,
    maxSummaryChars = MAX_CALLOUT_SUMMARY_CHARS,
} = {}) {
    const badge = badgeForCalloutTone(callout.tone);
    const address = truncateCalloutAddress(callout.address, maxAddressChars);
    const rawSummary = truncateCalloutSummary(callout.text, maxSummaryChars);
    const summary = rawSummary !== "" ? rawSummary : callout.tone;
    const signature = `${callout.tone}\u0000${callout.pinned ? 1 : 0}\u0000${callout.swatch.name}\u0000${address}\u0000${summary}`;
    return { badge, address, summary, signature };
}

/**
 * {§xr-world-callouts} Compute opacity in `[0, 1]` for a pinned human gate (`1.0` continuously)
 * vs. a TTL-bounded transient callout over `PLURNK_XR_CALLOUT_MS`.
 * @param {Pick<SpatialCallout, "pinned" | "createdAtMs" | "expiresAtMs">} callout
 * @param {number} nowMs
 * @param {number} [defaultCalloutMs]
 * @returns {number}
 */
export function computeCalloutOpacity(callout, nowMs, defaultCalloutMs = 8000) {
    if (callout.pinned || callout.expiresAtMs === null) {
        return 1;
    }
    const remainingMs = callout.expiresAtMs - nowMs;
    if (!(remainingMs > 0)) {
        return 0;
    }
    const totalMs = typeof callout.createdAtMs === "number" && callout.expiresAtMs > callout.createdAtMs
        ? callout.expiresAtMs - callout.createdAtMs
        : Math.max(1000, defaultCalloutMs);
    const progress = clamp01(1 - remainingMs / totalMs);
    if (progress <= CALLOUT_HOLD_FRACTION) {
        return 1;
    }
    const fadeT = clamp01((progress - CALLOUT_HOLD_FRACTION) / (1 - CALLOUT_HOLD_FRACTION));
    const u = 1 - fadeT;
    return round4(u * u * (3 - 2 * u));
}

/**
 * {§xr-world-callouts} Compute world-space callout card center anchored above and outward-beside
 * its owning constellation bubble while clamping horizontal azimuth so the entire billboard width
 * stays strictly outside the central `±28°` 2D foreground window corridor.
 * @param {{
 *   readonly basePosition: Vec3,
 *   readonly nodeKind?: ConstellationNode["kind"] | null,
 *   readonly stackIndex?: number,
 *   readonly widthM?: number,
 *   readonly heightM?: number,
 * }} params
 */
export function computeCalloutAnchor({
    basePosition,
    nodeKind = null,
    stackIndex = 0,
    widthM = CALLOUT_WIDTH_M,
    heightM = CALLOUT_HEIGHT_M,
}) {
    const orbRadius = nodeKind ? radiusForNodeKind(nodeKind) : NODE_RADIUS_M.session;
    const rawR = Math.hypot(basePosition.x, basePosition.z);
    const radiusM = Math.max(MIN_CALLOUT_RADIUS_M, rawR);
    const rawAzimuth = rawR < 1e-5
        ? -(38 * DEG_TO_RAD)
        : Math.atan2(basePosition.x, -basePosition.z);
    const wingSign = rawAzimuth < 0 ? -1 : rawAzimuth > 0 ? 1 : -1;

    let azimuthRad = Math.abs(rawAzimuth) < Math.PI * 0.75
        ? rawAzimuth + wingSign * (OUTWARD_NUDGE_M / radiusM)
        : rawAzimuth;

    const halfSpanRad = Math.atan2(widthM * 0.5, radiusM);
    const minClearAzimuthRad = (CALLOUT_CORRIDOR_DEG + CALLOUT_CORRIDOR_MARGIN_DEG) * DEG_TO_RAD + halfSpanRad;
    if (Math.abs(azimuthRad) < minClearAzimuthRad) {
        azimuthRad = wingSign * minClearAzimuthRad;
    }

    const innerEdgeAzimuthRad = wingSign * (Math.abs(azimuthRad) - halfSpanRad);
    const elevationM = basePosition.y
        + orbRadius
        + heightM * 0.5
        + VERTICAL_CLEARANCE_M
        + stackIndex * (heightM + STACK_GAP_M);

    return {
        center: {
            x: round4(radiusM * Math.sin(azimuthRad)),
            y: round4(elevationM),
            z: round4(-radiusM * Math.cos(azimuthRad)),
        },
        azimuthRad,
        innerEdgeAzimuthRad,
        elevationM,
        radiusM,
    };
}

/**
 * {§xr-world-callouts} Compute horizon-level world-space `{ right, up, distanceSq }` axes so a
 * callout billboard faces the viewer identically across both stereo eyes without roll warp.
 * @param {Vec3} center
 * @param {Vec3} viewerPosition
 */
export function computeCalloutBillboardBasis(center, viewerPosition) {
    const dx = viewerPosition.x - center.x;
    const dy = viewerPosition.y - center.y;
    const dz = viewerPosition.z - center.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;
    const normal = normalizeVec3(dx, dy, dz, { x: 0, y: 0, z: 1 });
    const right = normalizeVec3(normal.z, 0, -normal.x, { x: 1, y: 0, z: 0 });
    const up = normalizeVec3(
        normal.y * right.z - normal.z * right.y,
        normal.z * right.x - normal.x * right.z,
        normal.x * right.y - normal.y * right.x,
        { x: 0, y: 1, z: 0 },
    );
    return { right, up, distanceSq };
}

/**
 * {§xr-world-callouts} Project visible `frame.callouts` into back-to-front sorted world-space
 * billboard quad placements anchored to smoothed constellation node positions.
 * @param {{
 *   readonly callouts: readonly SpatialCallout[],
 *   readonly nodeAnchors?: ReadonlyMap<string, {
 *     readonly kind: ConstellationNode["kind"],
 *     readonly anchorX: number,
 *     readonly anchorY: number,
 *     readonly anchorZ: number,
 *   }> | null,
 *   readonly viewerPosition: Vec3,
 *   readonly nowMs: number,
 *   readonly calloutMs?: number,
 *   readonly widthM?: number,
 *   readonly heightM?: number,
 * }} params
 * @returns {CalloutQuadPlacement[]}
 */
export function layoutCallouts({
    callouts,
    nodeAnchors = null,
    viewerPosition,
    nowMs,
    calloutMs = 8000,
    widthM = CALLOUT_WIDTH_M,
    heightM = CALLOUT_HEIGHT_M,
}) {
    /** @type {Map<string, number>} */
    const stackCountByGroup = new Map();
    /** @type {CalloutQuadPlacement[]} */
    const placements = [];

    for (const callout of callouts) {
        const opacity = computeCalloutOpacity(callout, nowMs, calloutMs);
        if (opacity <= 0.004) continue;

        const smoothed = callout.anchorNodeId && nodeAnchors
            ? nodeAnchors.get(callout.anchorNodeId)
            : undefined;
        const basePosition = smoothed
            ? { x: smoothed.anchorX, y: smoothed.anchorY, z: smoothed.anchorZ }
            : callout.position;
        const nodeKind = smoothed?.kind ?? null;
        const groupKey = callout.anchorNodeId
            ?? `${Math.round(basePosition.x * 20)}:${Math.round(basePosition.y * 20)}:${Math.round(basePosition.z * 20)}`;
        const stackIndex = stackCountByGroup.get(groupKey) ?? 0;
        stackCountByGroup.set(groupKey, stackIndex + 1);

        const anchored = computeCalloutAnchor({
            basePosition,
            nodeKind,
            stackIndex,
            widthM,
            heightM,
        });
        const basis = computeCalloutBillboardBasis(anchored.center, viewerPosition);

        placements.push({
            callout,
            center: anchored.center,
            right: basis.right,
            up: basis.up,
            widthM,
            heightM,
            opacity,
            azimuthRad: anchored.azimuthRad,
            innerEdgeAzimuthRad: anchored.innerEdgeAzimuthRad,
            distanceSq: basis.distanceSq,
        });
    }

    // Painter's sort farthest-to-nearest from viewer for clean premultiplied alpha compositing.
    placements.sort((a, b) => b.distanceSq - a.distanceSq);
    return placements;
}

/**
 * Trace a rounded rectangle subpath using standard Canvas 2D quadratic curves.
 * @param {CalloutCanvasContext2DLike} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} radius
 */
function traceRoundedRect(ctx, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

/**
 * Clamp text by pixel width when `ctx.measureText` is available so wide glyphs never overflow.
 * @param {CalloutCanvasContext2DLike} ctx
 * @param {string} text
 * @param {number} maxWidthPx
 * @returns {string}
 */
function fitTextToPixelWidth(ctx, text, maxWidthPx) {
    if (typeof ctx.measureText !== "function" || text === "") return text;
    if (ctx.measureText(text).width <= maxWidthPx) return text;

    const cps = Array.from(text.endsWith("\u2026") ? text.slice(0, -1) : text);
    let lo = 1;
    let hi = cps.length;
    let best = "\u2026";
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const candidate = `${cps.slice(0, mid).join("").trimEnd()}\u2026`;
        if (ctx.measureText(candidate).width <= maxWidthPx) {
            best = candidate;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return best;
}

/**
 * Format `[0..1]` sRGB channels into `r, g, b` integer triplet string.
 * @param {readonly [number, number, number]} rgb
 */
function rgbTriplet(rgb) {
    const r = Math.round(clamp01(rgb[0]) * 255);
    const g = Math.round(clamp01(rgb[1]) * 255);
    const b = Math.round(clamp01(rgb[2]) * 255);
    return `${r}, ${g}, ${b}`;
}

/**
 * {§xr-world-callouts} Rasterize a crisp single-line `<workspace>#<session>` + summary Pop-Up card
 * onto a 2D `OffscreenCanvas` context.
 * @param {CalloutCanvasContext2DLike} ctx
 * @param {Pick<SpatialCallout, "tone" | "pinned" | "swatch">} callout
 * @param {FormattedCalloutCopy} copy
 * @param {number} [widthPx]
 * @param {number} [heightPx]
 */
export function rasterizeCalloutCard(
    ctx,
    callout,
    copy,
    widthPx = CALLOUT_CANVAS_WIDTH_PX,
    heightPx = CALLOUT_CANVAS_HEIGHT_PX,
) {
    const accent = rgbTriplet(callout.swatch.rgb);
    ctx.clearRect(0, 0, widthPx, heightPx);

    // Translucent dark peripheral card body + OKLCH semantic/workspace border
    traceRoundedRect(ctx, 6, 8, widthPx - 12, heightPx - 16, 18);
    ctx.fillStyle = "rgba(8, 13, 12, 0.9)";
    ctx.fill();
    ctx.lineWidth = callout.pinned ? 2.5 : 1.75;
    ctx.strokeStyle = `rgba(${accent}, ${callout.pinned ? 0.9 : 0.65})`;
    ctx.stroke();

    // Left vertical identity bar
    traceRoundedRect(ctx, 16, 20, 6, heightPx - 40, 3);
    ctx.fillStyle = `rgb(${accent})`;
    ctx.fill();

    // Tone pill badge (`GATE` | `REPLY` | `DONE` | `FAIL` | `WARN`)
    ctx.font = "700 15px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const measuredBadgeW = typeof ctx.measureText === "function"
        ? ctx.measureText(copy.badge).width
        : copy.badge.length * 9.5;
    const badgeW = Math.ceil(measuredBadgeW + 18);
    const badgeX = 32;
    const badgeY = 23;
    const badgeH = 28;
    traceRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 8);
    ctx.fillStyle = `rgba(${accent}, 0.22)`;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = `rgba(${accent}, 0.6)`;
    ctx.stroke();

    ctx.fillStyle = callout.tone === "gate"
        ? "#ffe6a3"
        : callout.tone === "failed"
            ? "#ffc4b8"
            : "#e9f5f1";
    ctx.fillText(copy.badge, badgeX + 9, badgeY + badgeH * 0.5);

    // Canonical `<workspace>#<session>` header
    const addrX = badgeX + badgeW + 12;
    const maxAddrPx = Math.max(80, widthPx - addrX - 22);
    ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = "#f3f8f6";
    const fittedAddress = fitTextToPixelWidth(ctx, copy.address, maxAddrPx);
    ctx.fillText(fittedAddress, addrX, badgeY + badgeH * 0.5, maxAddrPx);

    // Single-line summary / reply excerpt
    const summaryX = 32;
    const maxSummaryPx = Math.max(100, widthPx - summaryX - 22);
    ctx.font = "500 20px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = callout.tone === "gate"
        ? "#ffeab8"
        : callout.tone === "failed"
            ? "#ffd5cc"
            : "#c7d6d1";
    const fittedSummary = fitTextToPixelWidth(ctx, copy.summary, maxSummaryPx);
    ctx.fillText(fittedSummary, summaryX, 86, maxSummaryPx);

    return {
        badge: copy.badge,
        address: fittedAddress,
        summary: fittedSummary,
    };
}

/**
 * {§xr-world-callouts} Allocate an `OffscreenCanvas` 2D raster surface when supported by the
 * runtime, returning `null` gracefully in headless / non-OffscreenCanvas environments.
 * @param {number} [widthPx]
 * @param {number} [heightPx]
 * @returns {CalloutCanvasSurface | null}
 */
export function defaultCreateCalloutSurface(
    widthPx = CALLOUT_CANVAS_WIDTH_PX,
    heightPx = CALLOUT_CANVAS_HEIGHT_PX,
) {
    if (typeof OffscreenCanvas !== "function") {
        return null;
    }
    try {
        const canvas = new OffscreenCanvas(widthPx, heightPx);
        const ctx = /** @type {CalloutCanvasContext2DLike | null} */ (
            /** @type {unknown} */ (canvas.getContext("2d"))
        );
        if (!ctx) return null;
        return { canvas, ctx };
    } catch {
        return null;
    }
}

/**
 * {§xr-world-callouts} Bounded LRU `WebGLTexture` cache backed by a single reusable
 * `OffscreenCanvas` surface. Reuses textures across frames, re-uploads in place when a callout's
 * copy changes, evicts oldest inactive entries first, and deletes all GPU textures on `dispose()`.
 * @param {{
 *   readonly gl: WebGL2RenderingContext,
 *   readonly createSurface?: (widthPx: number, heightPx: number) => CalloutCanvasSurface | null,
 *   readonly maxEntries?: number,
 *   readonly widthPx?: number,
 *   readonly heightPx?: number,
 * }} options
 */
export function createCalloutTextureCache({
    gl,
    createSurface = defaultCreateCalloutSurface,
    maxEntries = DEFAULT_MAX_CALLOUT_TEXTURES,
    widthPx = CALLOUT_CANVAS_WIDTH_PX,
    heightPx = CALLOUT_CANVAS_HEIGHT_PX,
}) {
    const cap = Math.max(1, Math.trunc(maxEntries));
    /** @type {Map<string, { texture: WebGLTexture, signature: string }>} */
    const entries = new Map();
    /** @type {CalloutCanvasSurface | null} */
    let surface = null;
    let surfaceProbed = false;
    let uploads = 0;
    let hits = 0;
    let evictions = 0;

    function ensureSurface() {
        if (!surfaceProbed) {
            surfaceProbed = true;
            surface = createSurface(widthPx, heightPx);
        }
        return surface;
    }

    /**
     * @param {WebGLTexture} texture
     * @param {CalloutCanvasSurface} readySurface
     */
    function uploadSurfaceToTexture(texture, readySurface) {
        const texTarget = gl.TEXTURE_2D ?? GL_TEXTURE_2D;
        const rgba = gl.RGBA ?? GL_RGBA;
        const ubyte = gl.UNSIGNED_BYTE ?? GL_UNSIGNED_BYTE;
        const unpackPremul = gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL ?? GL_UNPACK_PREMULTIPLY_ALPHA_WEBGL;

        gl.bindTexture?.(texTarget, texture);
        gl.pixelStorei?.(unpackPremul, 1);
        gl.texImage2D?.(
            texTarget,
            0,
            rgba,
            rgba,
            ubyte,
            /** @type {TexImageSource} */ (readySurface.canvas),
        );
        gl.pixelStorei?.(unpackPremul, 0);
        gl.bindTexture?.(texTarget, null);
        uploads += 1;
    }

    /**
     * Evict one oldest entry, preferring entries not present in `activeIds` so visible pinned gates stay resident.
     * @param {ReadonlySet<string> | null} activeIds
     */
    function evictOne(activeIds) {
        /** @type {string | undefined} */
        let victimKey;
        if (activeIds && activeIds.size > 0) {
            for (const key of entries.keys()) {
                if (!activeIds.has(key)) {
                    victimKey = key;
                    break;
                }
            }
        }
        if (victimKey === undefined) {
            victimKey = entries.keys().next().value;
        }
        if (victimKey === undefined) return;
        const victim = entries.get(victimKey);
        entries.delete(victimKey);
        if (victim) {
            gl.deleteTexture?.(victim.texture);
            evictions += 1;
        }
    }

    /**
     * Acquire a ready `WebGLTexture` for `callout`, or `null` if `OffscreenCanvas` is unavailable.
     * @param {SpatialCallout} callout
     * @param {ReadonlySet<string> | null} [activeIds]
     * @returns {WebGLTexture | null}
     */
    function acquire(callout, activeIds = null) {
        if (typeof gl.createTexture !== "function") {
            return null;
        }
        const copy = formatCalloutCopy(callout);
        const existing = entries.get(callout.id);
        if (existing) {
            entries.delete(callout.id);
            entries.set(callout.id, existing);
            if (existing.signature === copy.signature) {
                hits += 1;
                return existing.texture;
            }
            const readySurface = ensureSurface();
            if (!readySurface) return null;
            rasterizeCalloutCard(readySurface.ctx, callout, copy, widthPx, heightPx);
            uploadSurfaceToTexture(existing.texture, readySurface);
            existing.signature = copy.signature;
            return existing.texture;
        }

        const readySurface = ensureSurface();
        if (!readySurface) {
            return null;
        }

        while (entries.size >= cap) {
            evictOne(activeIds);
        }

        const texture = gl.createTexture();
        if (!texture) return null;

        const texTarget = gl.TEXTURE_2D ?? GL_TEXTURE_2D;
        const linear = gl.LINEAR ?? GL_LINEAR;
        const clampEdge = gl.CLAMP_TO_EDGE ?? GL_CLAMP_TO_EDGE;
        gl.bindTexture?.(texTarget, texture);
        gl.texParameteri?.(texTarget, gl.TEXTURE_MIN_FILTER ?? GL_TEXTURE_MIN_FILTER, linear);
        gl.texParameteri?.(texTarget, gl.TEXTURE_MAG_FILTER ?? GL_TEXTURE_MAG_FILTER, linear);
        gl.texParameteri?.(texTarget, gl.TEXTURE_WRAP_S ?? GL_TEXTURE_WRAP_S, clampEdge);
        gl.texParameteri?.(texTarget, gl.TEXTURE_WRAP_T ?? GL_TEXTURE_WRAP_T, clampEdge);

        rasterizeCalloutCard(readySurface.ctx, callout, copy, widthPx, heightPx);
        uploadSurfaceToTexture(texture, readySurface);
        entries.set(callout.id, { texture, signature: copy.signature });
        return texture;
    }

    function dispose() {
        for (const entry of entries.values()) {
            gl.deleteTexture?.(entry.texture);
        }
        entries.clear();
        surface = null;
    }

    return {
        acquire,
        dispose,
        /** @param {string} id */
        has(id) {
            return entries.has(id);
        },
        get size() {
            return entries.size;
        },
        get uploads() {
            return uploads;
        },
        get hits() {
            return hits;
        },
        get evictions() {
            return evictions;
        },
    };
}
