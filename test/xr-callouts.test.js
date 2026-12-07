import assert from "node:assert/strict";
import { test } from "node:test";
import { SEMANTIC_PALETTE, WORKSPACE_PALETTE } from "../xr/engine/palette.js";
import { createPeripheralTopology } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";
import {
    CALLOUT_CANVAS_HEIGHT_PX,
    CALLOUT_CANVAS_WIDTH_PX,
    CALLOUT_CORRIDOR_DEG,
    CALLOUT_HEIGHT_M,
    CALLOUT_WIDTH_M,
    computeCalloutAnchor,
    computeCalloutBillboardBasis,
    computeCalloutOpacity,
    createCalloutTextureCache,
    defaultCreateCalloutSurface,
    formatCalloutCopy,
    layoutCallouts,
    rasterizeCalloutCard,
    truncateCalloutAddress,
    truncateCalloutSummary,
} from "../xr/engine/xr-callouts.js";

/**
 * Deterministic 2D OffscreenCanvas mock recording draw calls and glyph widths.
 * @param {number} [pxPerChar]
 */
function createRecordingSurface(pxPerChar = 10) {
    /** @type {Array<{ text: string, x: number, y: number, maxWidth: number | undefined }>} */
    const texts = [];
    let clears = 0;
    let fills = 0;
    let strokes = 0;

    /** @type {import("../xr/engine/xr-callouts.js").CalloutCanvasContext2DLike} */
    const ctx = {
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        font: "16px monospace",
        textBaseline: "middle",
        textAlign: "left",
        clearRect() {
            clears += 1;
        },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        closePath() {},
        fill() {
            fills += 1;
        },
        stroke() {
            strokes += 1;
        },
        fillText(text, x, y, maxWidth) {
            texts.push({ text, x, y, maxWidth });
        },
        measureText(text) {
            return { width: Array.from(text).length * pxPerChar };
        },
    };

    return {
        surface: { canvas: { width: CALLOUT_CANVAS_WIDTH_PX, height: CALLOUT_CANVAS_HEIGHT_PX }, ctx },
        texts,
        get clears() {
            return clears;
        },
        get fills() {
            return fills;
        },
        get strokes() {
            return strokes;
        },
    };
}

/**
 * Lightweight WebGL2 texture mock recording create/upload/delete calls.
 */
function createTextureGlMock() {
    /** @type {Array<{ id: number }>} */
    const created = [];
    /** @type {Array<{ id: number }>} */
    const deleted = [];
    let texImageUploads = 0;
    /** @type {Array<[number, number]>} */
    const pixelStores = [];
    let seq = 1;

    const gl = /** @type {WebGL2RenderingContext} */ (/** @type {unknown} */ ({
        TEXTURE_2D: 0x0de1,
        RGBA: 0x1908,
        UNSIGNED_BYTE: 0x1401,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        LINEAR: 0x2601,
        CLAMP_TO_EDGE: 0x812f,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        createTexture() {
            const tex = { id: seq++ };
            created.push(tex);
            return tex;
        },
        deleteTexture(tex) {
            deleted.push(tex);
        },
        bindTexture() {},
        texParameteri() {},
        pixelStorei(pname, param) {
            pixelStores.push([pname, param]);
        },
        texImage2D() {
            texImageUploads += 1;
        },
    }));

    return {
        gl,
        created,
        deleted,
        pixelStores,
        get texImageUploads() {
            return texImageUploads;
        },
    };
}

test("{§xr-world-callouts} truncateCalloutAddress and formatCalloutCopy preserve <workspace>#<session> structure and code-point integrity", () => {
    assert.equal(truncateCalloutAddress("plurnk-xr#session1", 34), "plurnk-xr#session1");
    assert.equal(truncateCalloutAddress("   \n  ", 34), "plurnk");

    // Long workspace + short session keeps #<session> intact
    const longWs = truncateCalloutAddress("enterprise-platform-monorepo-workspace#worker-4", 26);
    assert.ok(Array.from(longWs).length <= 26);
    assert.match(longWs, /^enterprise-platf…#worker-4$/u);

    // Short workspace + long session keeps <workspace># intact
    const longSess = truncateCalloutAddress("plurnk-xr#delegated-verification-subagent-session-12", 28);
    assert.ok(Array.from(longSess).length <= 28);
    assert.match(longSess, /^plurnk-xr#delegated-verific…$/u);

    // Both long preserves both sides + '#'
    const bothLong = truncateCalloutAddress(
        "very-long-workspace-alpha-beta#very-long-session-gamma-delta",
        26,
    );
    assert.ok(Array.from(bothLong).length <= 26);
    assert.ok(bothLong.includes("#"));
    const [wsPart, sessPart] = bothLong.split("#");
    assert.ok(wsPart.endsWith("…") && sessPart.endsWith("…"));

    // Astral-plane emoji code points never split into lone UTF-16 surrogates
    const emojiTrunc = truncateCalloutSummary("Ship 🚀🚀🚀🚀🚀🚀🚀🚀 shader\n\tpipeline", 12);
    assert.equal(emojiTrunc, "Ship 🚀🚀🚀🚀🚀🚀…");
    for (let i = 0; i < emojiTrunc.length; i += 1) {
        const code = emojiTrunc.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = emojiTrunc.charCodeAt(i + 1);
            assert.ok(next >= 0xdc00 && next <= 0xdfff, "high surrogate paired with low surrogate");
            i += 1;
        } else {
            assert.ok(code < 0xdc00 || code > 0xdfff, "no lone low surrogate");
        }
    }

    const gateCopy = formatCalloutCopy({
        tone: "gate",
        pinned: true,
        address: "plurnk-xr#s1",
        text: "  rm   -rf\n  dist  ",
        swatch: SEMANTIC_PALETTE.gate,
    });
    assert.equal(gateCopy.badge, "GATE");
    assert.equal(gateCopy.address, "plurnk-xr#s1");
    assert.equal(gateCopy.summary, "rm -rf dist");
});

test("{§xr-world-callouts} computeCalloutOpacity holds pinned gates continuously at 1.0 and smooth-fades transients over PLURNK_XR_CALLOUT_MS", () => {
    const pinnedGate = {
        pinned: true,
        createdAtMs: null,
        expiresAtMs: null,
    };
    assert.equal(computeCalloutOpacity(pinnedGate, 0, 8000), 1);
    assert.equal(computeCalloutOpacity(pinnedGate, 8_000, 8000), 1);
    assert.equal(computeCalloutOpacity(pinnedGate, 3_600_000, 8000), 1);

    const transientReply = {
        pinned: false,
        createdAtMs: 1000,
        expiresAtMs: 9000,
    };
    const opStart = computeCalloutOpacity(transientReply, 1000, 8000);
    const opHold = computeCalloutOpacity(transientReply, 3800, 8000);
    const opMid = computeCalloutOpacity(transientReply, 5000, 8000);
    const opLate = computeCalloutOpacity(transientReply, 7400, 8000);
    const opTail = computeCalloutOpacity(transientReply, 8600, 8000);
    const opEnd = computeCalloutOpacity(transientReply, 9000, 8000);
    const opPast = computeCalloutOpacity(transientReply, 12_000, 8000);

    assert.equal(opStart, 1, "legible at full opacity immediately on arrival");
    assert.equal(opHold, 1, "holds full contrast across initial reading plateau");
    assert.ok(opHold > opMid && opMid > opLate && opLate > opTail && opTail > 0, "monotonic smooth fade");
    assert.equal(opEnd, 0, "reaches 0 cleanly at expiresAtMs");
    assert.equal(opPast, 0, "stays 0 past expiresAtMs");
});

test("{§xr-world-callouts} computeCalloutAnchor and layoutCallouts stack above/beside bubbles and keep the entire billboard outside +-28 deg", () => {
    const corridorRad = (CALLOUT_CORRIDOR_DEG * Math.PI) / 180;

    // 1. Bubbles dragged near or directly inside the +-28 deg central 2D foreground window corridor
    for (const rawDeg of [-31, -18, -2, 0, 4, 21, 31]) {
        const rad = (rawDeg * Math.PI) / 180;
        const basePosition = {
            x: 1.8 * Math.sin(rad),
            y: 1.35,
            z: -1.8 * Math.cos(rad),
        };
        const anchored = computeCalloutAnchor({
            basePosition,
            nodeKind: "session",
            widthM: CALLOUT_WIDTH_M,
            heightM: CALLOUT_HEIGHT_M,
        });
        assert.ok(
            Math.abs(anchored.azimuthRad) > corridorRad,
            `callout center for ${rawDeg}° bubble clears ±28° corridor`,
        );
        assert.ok(
            Math.abs(anchored.innerEdgeAzimuthRad) > corridorRad,
            `callout inner quad edge (${((anchored.innerEdgeAzimuthRad * 180) / Math.PI).toFixed(1)}°) for ${rawDeg}° bubble clears ±28° corridor`,
        );
        assert.ok(
            anchored.center.y > basePosition.y + CALLOUT_HEIGHT_M * 0.5,
            "callout floats cleanly above owning bubble",
        );
        if (rawDeg > 0) {
            assert.ok(anchored.center.x > 0, "right-wing bubble keeps callout on right wing");
        } else {
            assert.ok(anchored.center.x < 0, "left/center bubble keeps callout on left wing");
        }
    }

    // 2. Unbound daemon-level warning/error notice from topology also stays outside +-28 deg
    const topology = createPeripheralTopology({ calloutMs: 6000, initialVisibility: "on" });
    const state = createWatchState();
    const noticeOut = reduceWatchEnvelope(state, {
        id: 1,
        event: "notice/event",
        timestamp: 2000,
        workspaceId: null,
        sessionId: null,
        data: {
            notice: { level: "warning", message: "Disk space below 5%" },
        },
    });
    topology.ingestCues(noticeOut.cues, 2000);
    const frame = topology.project(noticeOut.state, 2000);
    assert.equal(frame.callouts.length, 1);
    const placements = layoutCallouts({
        callouts: frame.callouts,
        viewerPosition: { x: 0, y: 1.35, z: 0 },
        nowMs: 2000,
        calloutMs: 6000,
    });
    assert.equal(placements.length, 1);
    assert.ok(Math.abs(placements[0].innerEdgeAzimuthRad) > corridorRad);

    // 3. Multiple callouts on the same session bubble stack vertically without overlap and face viewer horizon-level
    const sharedPos = { x: -1.14, y: 1.35, z: -1.46 };
    const stacked = layoutCallouts({
        callouts: [
            {
                id: "gate:1",
                pinned: true,
                tone: "gate",
                anchorNodeId: "session:1:10",
                address: "ws#s1",
                text: "Approve sh",
                swatch: SEMANTIC_PALETTE.gate,
                position: sharedPos,
                createdAtMs: null,
                expiresAtMs: null,
            },
            {
                id: "transient:1",
                pinned: false,
                tone: "reply",
                anchorNodeId: "session:1:10",
                address: "ws#s1",
                text: "Ready for review",
                swatch: WORKSPACE_PALETTE[0],
                position: sharedPos,
                createdAtMs: 2000,
                expiresAtMs: 8000,
            },
        ],
        viewerPosition: { x: 0, y: 1.6, z: 0 },
        nowMs: 2000,
        calloutMs: 6000,
    });
    assert.equal(stacked.length, 2);
    assert.ok(Math.abs(stacked[0].center.y - stacked[1].center.y) >= CALLOUT_HEIGHT_M + 0.02);
    for (const p of stacked) {
        assert.equal(p.right.y, 0, "billboard right axis remains horizon-locked");
    }

    const degenerateBasis = computeCalloutBillboardBasis({ x: 0, y: 2.0, z: 0 }, { x: 0, y: 1.35, z: 0 });
    assert.deepEqual(degenerateBasis.right, { x: 1, y: 0, z: 0 });
});

test("{§xr-world-callouts} OffscreenCanvas rasterizer clamps pixel width, reuses LRU textures, evicts inactive before pinned, and falls back without OffscreenCanvas", () => {
    // 1. Pixel-width fitting when glyphs are wide (22px per char)
    const wideRec = createRecordingSurface(22);
    const copy = formatCalloutCopy({
        tone: "reply",
        pinned: false,
        address: "plurnk-xr#session1",
        text: "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW",
        swatch: WORKSPACE_PALETTE[1],
    });
    const drawn = rasterizeCalloutCard(wideRec.surface.ctx, {
        tone: "reply",
        pinned: false,
        swatch: WORKSPACE_PALETTE[1],
    }, copy);
    assert.equal(wideRec.clears, 1);
    assert.ok(wideRec.fills >= 3 && wideRec.strokes >= 2);
    assert.ok(drawn.summary.endsWith("…"), "summary clamped by measureText pixel width");
    assert.equal(wideRec.texts.length, 3, "draws badge, <workspace>#<session>, and summary");

    // 2. Bounded LRU texture cache: hit reuse, in-place content update, inactive-first eviction, and dispose()
    const glMock = createTextureGlMock();
    let surfaceAllocations = 0;
    const cache = createCalloutTextureCache({
        gl: glMock.gl,
        maxEntries: 2,
        createSurface: () => {
            surfaceAllocations += 1;
            return createRecordingSurface(9).surface;
        },
    });

    const gateCallout = {
        id: "gate:proposal:1:10",
        pinned: true,
        tone: /** @type {const} */ ("gate"),
        anchorNodeId: "session:1:1",
        address: "ws-a#s1",
        text: "Approve deploy",
        swatch: SEMANTIC_PALETTE.gate,
        position: { x: -1.2, y: 1.35, z: -1.4 },
        createdAtMs: null,
        expiresAtMs: null,
    };
    const replyCallout = {
        id: "transient:1",
        pinned: false,
        tone: /** @type {const} */ ("reply"),
        anchorNodeId: "session:1:2",
        address: "ws-a#s2",
        text: "Tests green",
        swatch: WORKSPACE_PALETTE[0],
        position: { x: 1.2, y: 1.35, z: -1.4 },
        createdAtMs: 1000,
        expiresAtMs: 9000,
    };

    const texGate1 = cache.acquire(gateCallout, new Set([gateCallout.id]));
    const texGate2 = cache.acquire(gateCallout, new Set([gateCallout.id]));
    assert.equal(texGate1, texGate2, "unchanged callout reuses cached WebGLTexture");
    assert.equal(cache.uploads, 1);
    assert.equal(cache.hits, 1);
    assert.equal(surfaceAllocations, 1, "reuses one shared OffscreenCanvas across callouts");

    // Content change on same callout id re-rasterizes & re-uploads into the same WebGLTexture
    const renamedGate = { ...gateCallout, address: "ws-renamed#s1" };
    const texGateRenamed = cache.acquire(renamedGate, new Set([renamedGate.id]));
    assert.equal(texGateRenamed, texGate1, "re-uploads updated card in place without leaking texture handle");
    assert.equal(cache.uploads, 2);
    assert.equal(glMock.created.length, 1);

    // Fill 2nd slot with transient:1, then touch transient:1 so renamedGate is older in LRU order,
    // BUT keep renamedGate in activeIds when acquiring transient:2 -> inactive transient:1 is evicted first!
    const texReply1 = cache.acquire(replyCallout, new Set([renamedGate.id, replyCallout.id]));
    assert.ok(texReply1 && texReply1 !== texGate1);
    cache.acquire(replyCallout, new Set([renamedGate.id, replyCallout.id]));

    const reply2 = { ...replyCallout, id: "transient:2", text: "Build complete" };
    const texReply2 = cache.acquire(reply2, new Set([renamedGate.id, reply2.id]));
    assert.ok(texReply2);
    assert.equal(cache.size, 2);
    assert.equal(cache.evictions, 1);
    assert.equal(cache.has(renamedGate.id), true, "active pinned gate preserved over inactive entry");
    assert.equal(cache.has(replyCallout.id), false, "inactive expired transient evicted");
    assert.deepEqual(glMock.deleted, [texReply1], "evicted GPU texture immediately deleted");

    // Premultiplied alpha unpack state toggled cleanly around uploads
    assert.deepEqual(glMock.pixelStores.slice(0, 2), [[0x9241, 1], [0x9241, 0]]);

    // Dispose releases all remaining cached textures
    cache.dispose();
    assert.equal(cache.size, 0);
    assert.equal(glMock.deleted.length, 3, "all 3 allocated textures deleted by eviction + dispose()");

    // 3. Graceful headless fallback when OffscreenCanvas is unavailable
    assert.equal(typeof globalThis.OffscreenCanvas, "undefined");
    assert.equal(defaultCreateCalloutSurface(), null);
    const headlessGl = createTextureGlMock();
    const headlessCache = createCalloutTextureCache({ gl: headlessGl.gl });
    assert.equal(headlessCache.acquire(gateCallout), null);
    assert.equal(headlessGl.created.length, 0);
});
