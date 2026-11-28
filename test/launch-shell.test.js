import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setupDOM } from "on_the_money/test";
import { bootLaunchShell } from "../xr/app.js";
import { probeXrPosture } from "../xr/engine/posture.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";

const SOURCE_HTML = await readFile(new URL("../xr/index.html", import.meta.url), "utf8");
const BODY_MATCH = /<body\b[^>]*>([\s\S]*)<\/body>/iu.exec(SOURCE_HTML);

test("{§xr-browser-security} {§xr-launch-shell} probeXrPosture enforces Secure Context and cascades immersive-ar -> immersive-vr -> 2d", async () => {
    assert.equal(
        await probeXrPosture({
            isSecureContext: false,
            xr: { isSessionSupported: async () => true },
        }),
        "2d-insecure",
    );

    assert.equal(
        await probeXrPosture({
            isSecureContext: true,
            xr: { isSessionSupported: async (mode) => mode === "immersive-ar" },
        }),
        "immersive-ar",
    );

    assert.equal(
        await probeXrPosture({
            isSecureContext: true,
            xr: { isSessionSupported: async (mode) => mode === "immersive-vr" },
        }),
        "immersive-vr",
    );

    assert.equal(
        await probeXrPosture({
            isSecureContext: true,
            xr: { isSessionSupported: async () => Promise.reject(new Error("unsupported")) },
        }),
        "2d",
    );
});

test("{§xr-launch-shell} bootLaunchShell projects posture, visibility, audio preferences, and live open-gate reconciliation", async () => {
    assert.ok(BODY_MATCH, "xr/index.html contains a <body>");
    const dom = /** @type {{ document: Document, window: Window, Event: typeof Event }} */ (
        /** @type {unknown} */ (setupDOM(BODY_MATCH[1], { url: "https://localhost:1066/xr/" }))
    );
    const { document, window, Event: DomEvent } = dom;
    document.body.setAttribute("data-gain", "45");
    document.body.setAttribute("data-visibility", "on");
    const gainSpan = document.querySelector('[data-text="gain"]');
    const gainInput = /** @type {HTMLInputElement} */ (document.getElementById("xr-gain"));
    gainSpan.textContent = "45";
    gainInput.value = "45";

    /** @type {string[]} */
    const enteredModes = [];
    const shell = await bootLaunchShell({
        isSecureContext: true,
        xr: { isSessionSupported: async (mode) => mode === "immersive-ar" },
        connectWatch: false,
        onEnterXr: (mode) => enteredModes.push(mode),
    });

    try {
        assert.equal(shell.posture, "immersive-ar");
        assert.equal(document.body.getAttribute("data-xr-posture"), "immersive-ar");
        assert.equal(document.body.getAttribute("data-audio-muted"), "false");
        assert.equal(document.body.getAttribute("data-visibility"), "on");
        assert.equal(document.body.getAttribute("data-gate-state"), "clear");

        // Visibility selector updates topology + persists preference
        const passiveBtn = document.querySelector('[data-visibility-option="passive"]');
        passiveBtn.dispatchEvent(new DomEvent("click", { bubbles: true }));
        assert.equal(document.body.getAttribute("data-visibility"), "passive");
        assert.equal(passiveBtn.getAttribute("aria-pressed"), "true");
        assert.equal(shell.topology.visibilityMode, "passive");
        assert.equal(window.localStorage.getItem("plurnk-xr:visibility"), "passive");

        // Hydrate a Watch snapshot with an open proposal gate and verify 2D reconciliation
        const snapOutcome = reduceWatchEnvelope(createWatchState(), {
            id: 10,
            event: "notifications/snapshot",
            timestamp: 1000,
            workspaceId: null,
            sessionId: null,
            data: {
                reason: "initial",
                epoch: "e1",
                latestId: 10,
                workspaces: [{ id: 1, name: "plurnk-xr", projectRoot: "/repo", projectLabel: "plurnk-xr" }],
                sessions: [{
                    workspaceId: 1,
                    id: 7,
                    name: "session2",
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
                    sessionId: 7,
                    session: "session2",
                    loopId: 1,
                    turnId: 1,
                    coordinate: "1/1/1",
                    op: "sh",
                    target: { scheme: "sh", authority: null, pathname: null },
                    body: "git push",
                    attrs: {},
                    owner: "client",
                    disposition: { decision: "review" },
                    subject: { type: "command", command: "git push origin main", cwd: "/repo" },
                }],
                interactions: [],
                omitted: 0,
            },
        });
        shell.applyEnvelope(snapOutcome);
        assert.equal(document.body.getAttribute("data-gate-state"), "pending");
        assert.equal(document.querySelector('[data-text="workspace-count"]').textContent, "1");
        assert.equal(document.querySelector('[data-text="active-count"]').textContent, "1");
        assert.equal(document.querySelector('[data-text="gate-count"]').textContent, "1");
        const gateRows = document.querySelectorAll("#xr-gate-list > li");
        assert.equal(gateRows.length, 1);
        assert.equal(gateRows[0].querySelector('[data-text="gate-address"]').textContent, "plurnk-xr#session2");
        assert.equal(gateRows[0].querySelector('[data-text="gate-summary"]').textContent, "sh: git push origin main");

        gainInput.value = "80";
        gainInput.dispatchEvent(new DomEvent("input", { bubbles: true }));
        assert.equal(gainSpan.textContent, "80");
        assert.equal(window.localStorage.getItem("plurnk-xr:gain"), "80");

        const audioToggle = document.getElementById("xr-audio-toggle");
        audioToggle.dispatchEvent(new DomEvent("click", { bubbles: true }));
        assert.equal(audioToggle.getAttribute("aria-pressed"), "true");
        assert.equal(document.body.getAttribute("data-audio-muted"), "false");

        audioToggle.dispatchEvent(new DomEvent("click", { bubbles: true }));
        assert.equal(audioToggle.getAttribute("aria-pressed"), "false");
        assert.equal(document.body.getAttribute("data-audio-muted"), "true");
        assert.equal(window.localStorage.getItem("plurnk-xr:audio-muted"), "true");

        const arButton = document.querySelector('[data-xr-entry="immersive-ar"]');
        arButton.dispatchEvent(new DomEvent("click", { bubbles: true }));
        assert.deepEqual(enteredModes, ["immersive-ar"]);
    } finally {
        shell.dispose();
    }
});
