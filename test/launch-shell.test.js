import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setupDOM } from "on_the_money/test";
import { bootLaunchShell } from "../xr/app.js";
import { probeXrPosture } from "../xr/engine/posture.js";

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

test("{§xr-launch-shell} bootLaunchShell projects OTM posture state, persists gain/mute, and delegates XR entry", async () => {
    assert.ok(BODY_MATCH, "xr/index.html contains a <body>");
    const dom = /** @type {{ document: Document, window: Window, Event: typeof Event }} */ (
        /** @type {unknown} */ (setupDOM(BODY_MATCH[1], { url: "https://localhost:1066/xr/" }))
    );
    const { document, window, Event: DomEvent } = dom;
    document.body.setAttribute("data-gain", "45");
    const gainSpan = document.querySelector('[data-text="gain"]');
    const gainInput = /** @type {HTMLInputElement} */ (document.getElementById("xr-gain"));
    gainSpan.textContent = "45";
    gainInput.value = "45";

    /** @type {string[]} */
    const enteredModes = [];
    const shell = await bootLaunchShell({
        isSecureContext: true,
        xr: { isSessionSupported: async (mode) => mode === "immersive-ar" },
        onEnterXr: (mode) => enteredModes.push(mode),
    });

    try {
        assert.equal(shell.posture, "immersive-ar");
        assert.equal(document.body.getAttribute("data-xr-posture"), "immersive-ar");
        assert.equal(document.body.getAttribute("data-audio-muted"), "false");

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
