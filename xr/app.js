import { $, $$, on, the } from "on_the_money";
import { probeXrPosture } from "./engine/posture.js";
import { createPeripheralTopology } from "./engine/topology.js";
import { createWatchState } from "./engine/watch-store.js";
import { connectWatchPlane } from "./watch-client.js";

/** @typedef {import("./engine/posture.js").XrSystemLike} XrSystemLike */
/** @typedef {import("./engine/topology.js").VisibilityMode} VisibilityMode */

const LAYOUT_STORAGE_KEY = "plurnk-xr:layout";

/** @param {unknown} raw @returns {VisibilityMode} */
function normalizeVisibility(raw) {
    return raw === "passive" || raw === "off" ? raw : "on";
}

/** @returns {unknown} */
function readStoredLayout() {
    try {
        const raw = typeof window !== "undefined" ? window.localStorage?.getItem(LAYOUT_STORAGE_KEY) : null;
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

/** @param {unknown} layout */
function writeStoredLayout(layout) {
    try {
        if (typeof window !== "undefined") {
            window.localStorage?.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
        }
    } catch {
        // Ignore storage quota/privacy restrictions.
    }
}

/**
 * {§xr-launch-shell} Boot the OTM 2D launch/monitor shell, connect the `GET /notifications`
 * Watch Plane stream when enabled, and bind `xr/engine/topology.js` without leaking OTM into `xr/engine/`.
 * @param {{
 *   readonly isSecureContext: boolean,
 *   readonly xr?: XrSystemLike | null,
 *   readonly notificationsUrl?: string | null,
 *   readonly connectWatch?: boolean,
 *   readonly calloutMs?: number,
 *   readonly onEnterXr?: (mode: "immersive-ar" | "immersive-vr") => void,
 *   readonly onWorldFrame?: (
 *     frame: import("./engine/topology.js").PeripheralWorldFrame,
 *     cues: readonly import("./engine/watch-store.js").SalienceCue[],
 *   ) => void,
 * }} env
 */
export async function bootLaunchShell(env) {
    const htmlRoot = $("html");
    const serverInitialVisibility = normalizeVisibility(the("visibility"));
    await the.boot({
        namespace: "plurnk-xr",
        persistKeys: ["audio-muted", "gain", "visibility"],
    });

    const gainInput = /** @type {HTMLInputElement | null} */ ($("#xr-gain"));
    const storedGain = the("gain");
    if (gainInput && storedGain !== null) {
        gainInput.value = storedGain;
        the("gain", storedGain);
    }

    if (the("audio-muted") === null) {
        the("audio-muted", "false");
    }

    const resolvedVisibility = normalizeVisibility(the("visibility") ?? serverInitialVisibility);
    const syncVisibilityButtons = (/** @type {VisibilityMode} */ mode) => {
        the("visibility", mode);
        for (const btn of $$("[data-visibility-option]")) {
            btn.setAttribute("aria-pressed", String(btn.getAttribute("data-visibility-option") === mode));
        }
    };
    syncVisibilityButtons(resolvedVisibility);

    const rawCalloutAttr = Number(htmlRoot?.getAttribute("data-callout-ms") ?? "");
    const calloutMs = env.calloutMs ?? (Number.isFinite(rawCalloutAttr) && rawCalloutAttr >= 1000 ? rawCalloutAttr : 8000);
    const topology = createPeripheralTopology({
        calloutMs,
        initialVisibility: resolvedVisibility,
    });
    const storedLayout = readStoredLayout();
    if (storedLayout !== null) {
        topology.importLayout(storedLayout);
    }

    let latestWatchState = createWatchState();

    /**
     * @param {readonly import("./engine/watch-store.js").SalienceCue[]} [cues]
     */
    const syncWorldAndMonitor = (cues = []) => {
        const nowMs = Date.now();
        if (cues.length > 0) {
            topology.ingestCues(cues, nowMs);
        }
        const frame = topology.project(latestWatchState, nowMs);
        the({
            "workspace-count": frame.counts.workspaces,
            "active-count": frame.counts.activeSessions,
            "gate-count": frame.counts.openGates,
            "gate-state": frame.counts.openGates > 0 ? "pending" : "clear",
        });
        if ($("#xr-gate-list") && $("#xr-gate-item")) {
            const openGates = [...latestWatchState.gates.values()];
            $.reconcile("#xr-gate-list", "#xr-gate-item", openGates, {
                key: (gate) => gate.key,
                fill: (el, gate) => {
                    the(el, {
                        "gate-address": gate.address,
                        "gate-summary": gate.summary,
                    });
                },
            });
        }
        env.onWorldFrame?.(frame, cues);
        return frame;
    };

    syncWorldAndMonitor();

    /** @type {Array<() => void>} */
    const cleanups = [
        on("main", "input", "#xr-gain", (_event, target) => {
            const input = /** @type {HTMLInputElement} */ (target);
            the("gain", input.value);
        }),
        on("main", "click", '[data-action="toggle-audio"]', (_event, button) => {
            const nextEnabled = button.getAttribute("aria-pressed") !== "true";
            button.setAttribute("aria-pressed", String(nextEnabled));
            the("audio-muted", nextEnabled ? "false" : "true");
        }),
        on("main", "click", '[data-action="set-visibility"]', (_event, button) => {
            const nextMode = normalizeVisibility(button.getAttribute("data-visibility-option"));
            topology.setVisibilityMode(nextMode);
            syncVisibilityButtons(nextMode);
            syncWorldAndMonitor();
        }),
        on("main", "click", '[data-action="enter-xr"]', (_event, button) => {
            const mode = button.getAttribute("data-xr-entry");
            if (mode === "immersive-ar" || mode === "immersive-vr") {
                env.onEnterXr?.(mode);
            }
        }),
    ];

    const notificationsUrl = env.notificationsUrl
        ?? htmlRoot?.getAttribute("data-notifications-url")
        ?? "/notifications";
    const watch = env.connectWatch === false
        ? null
        : connectWatchPlane({
            notificationsUrl,
            onConnectionChange: (state) => {
                the("connection", state);
            },
            onUpdate: (outcome) => {
                latestWatchState = outcome.state;
                syncWorldAndMonitor(outcome.cues);
            },
        });

    const posture = await probeXrPosture(env);
    the("xr-posture", posture);

    return {
        posture,
        topology,
        saveLayout() {
            writeStoredLayout(topology.exportLayout());
        },
        /** @param {import("./engine/watch-store.js").WatchReduceOutcome} outcome */
        applyEnvelope(outcome) {
            latestWatchState = outcome.state;
            return syncWorldAndMonitor(outcome.cues);
        },
        dispose() {
            watch?.dispose();
            for (const off of cleanups) off();
        },
    };
}

if (typeof window !== "undefined" && $("#xr-launch-card") !== null) {
    const nav = /** @type {Navigator & { xr?: XrSystemLike }} */ (window.navigator);
    void bootLaunchShell({
        isSecureContext: window.isSecureContext,
        xr: nav.xr ?? null,
    });
}
