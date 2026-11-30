import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setupDOM } from "on_the_money/test";
import { bootLaunchShell } from "../xr/app.js";
import { probeXrCapabilities, probeXrPosture } from "../xr/engine/posture.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";

const SOURCE_HTML = await readFile(new URL("../xr/index.html", import.meta.url), "utf8");
const BODY_MATCH = /<body\b[^>]*>([\s\S]*)<\/body>/iu.exec(SOURCE_HTML);

test("{§xr-browser-security} {§xr-launch-shell} probeXrCapabilities enforces Secure Context and probes immersive-vr and immersive-ar independently", async () => {
    assert.deepEqual(
        await probeXrCapabilities({
            isSecureContext: false,
            xr: { isSessionSupported: async () => true },
        }),
        { posture: "2d-insecure", vrSupported: false, arSupported: false },
    );

    assert.deepEqual(
        await probeXrCapabilities({
            isSecureContext: true,
            xr: { isSessionSupported: async () => true },
        }),
        { posture: "immersive-ar", vrSupported: true, arSupported: true },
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

test("{§xr-launch-shell} {§xr-spatial-audio} minimalist 2D airlock enables VR/AR buttons per capability and unlocks audio on entry", async () => {
    assert.ok(BODY_MATCH, "xr/index.html contains a <body>");
    const dom = /** @type {{ document: Document, window: Window, Event: typeof Event }} */ (
        /** @type {unknown} */ (setupDOM(BODY_MATCH[1], { url: "https://localhost:1066/xr/" }))
    );
    const { document, Event: DomEvent } = dom;
    document.body.setAttribute("data-gain", "45");
    document.body.setAttribute("data-visibility", "passive");

    let audioResumed = false;
    /** @type {string[]} */
    const enteredModes = [];

    const shell = await bootLaunchShell({
        isSecureContext: true,
        xr: {
            isSessionSupported: async () => true,
        },
        connectWatch: false,
        createAudioContext: () => ({
            state: audioResumed ? "running" : "suspended",
            currentTime: 0,
            destination: {},
            listener: {},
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
            async resume() {
                audioResumed = true;
            },
            async close() {},
        }),
        onEnterXr: (mode) => enteredModes.push(mode),
    });

    try {
        assert.equal(shell.posture, "immersive-ar");
        assert.equal(document.body.getAttribute("data-xr-posture"), "immersive-ar");
        assert.equal(document.body.getAttribute("data-visibility"), "passive");
        assert.equal(shell.audio.gain, 0.45);
        assert.equal(shell.topology.visibilityMode, "passive");

        // Mascot + [Enter VR] + [Enter AR] buttons are present and both enabled when headset supports both
        const mascot = document.getElementById("xr-mascot");
        assert.ok(mascot);
        assert.match(mascot.getAttribute("src") ?? "", /plurnk-3d\.svg$/u);

        const vrBtn = /** @type {HTMLButtonElement} */ (document.querySelector('[data-xr-mode="immersive-vr"]'));
        const arBtn = /** @type {HTMLButtonElement} */ (document.querySelector('[data-xr-mode="immersive-ar"]'));
        assert.equal(vrBtn.disabled, false);
        assert.equal(arBtn.disabled, false);

        const runtimeNote = document.querySelector('[data-posture-key="2d"]');
        assert.equal(runtimeNote?.textContent, "No WebXR VR or AR runtime detected.");

        // Hydrate a Watch snapshot and ensure world projection streams cleanly into topology + audio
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
                proposals: [],
                interactions: [],
                omitted: 0,
            },
        });
        const frame = shell.applyEnvelope(snapOutcome);
        assert.equal(frame.counts.workspaces, 1);
        assert.equal(frame.counts.activeSessions, 1);

        vrBtn.dispatchEvent(new DomEvent("click", { bubbles: true }));
        arBtn.dispatchEvent(new DomEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        assert.equal(audioResumed, true, "clicking Enter VR/AR unlocks AudioContext in the user gesture");
        assert.deepEqual(enteredModes, ["immersive-vr", "immersive-ar"]);
    } finally {
        shell.dispose();
    }
});
