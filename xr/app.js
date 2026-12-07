import { $, on, the } from "on_the_money";
import { beginSignInHandoff } from "./auth.js";
import { createSpatialAudioEngine } from "./engine/audio.js";
import { probeXrCapabilities } from "./engine/posture.js";
import { createPeripheralTopology } from "./engine/topology.js";
import { createWatchState } from "./engine/watch-store.js";
import { createXrControllerInput } from "./engine/xr-input.js";
import { createXrConstellationRenderer } from "./engine/xr-renderer.js";
import { connectWatchPlane } from "./watch-client.js";

/** @typedef {import("./engine/posture.js").XrSystemLike} XrSystemLike */
/** @typedef {import("./engine/topology.js").VisibilityMode} VisibilityMode */
/** @typedef {import("./engine/audio.js").AudioContextLike} AudioContextLike */

const LAYOUT_STORAGE_KEY = "plurnk-xr:layout";

/** @param {unknown} raw @returns {VisibilityMode} */
function normalizeVisibility(raw) {
    return raw === "passive" || raw === "off" ? raw : "on";
}

/** @param {unknown} raw @returns {number} */
function parseGainPercent(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return 0.35;
    return Math.min(1, Math.max(0, num / 100));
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
 * {§xr-launch-shell} {§xr-spatial-audio} {§xr-constellation-renderer} {§xr-world-callouts} {§xr-controller-input}
 * Boot the minimalist OTM 2D airlock, stream the `GET /notifications` Watch Plane when enabled,
 * and bind `topology.js`, `audio.js`, `xr-input.js`, and `xr-renderer.js` without leaking OTM into `xr/engine/`.
 * @param {{
 *   readonly isSecureContext: boolean,
 *   readonly xr?: XrSystemLike | null,
 *   readonly notificationsUrl?: string | null,
 *   readonly connectWatch?: boolean,
 *   readonly calloutMs?: number,
 *   readonly createAudioContext?: () => AudioContextLike | null,
 *   readonly createGlContext?: () => WebGL2RenderingContext | null,
 *   readonly createCalloutSurface?: (
 *     widthPx: number,
 *     heightPx: number,
 *   ) => import("./engine/xr-callouts.js").CalloutCanvasSurface | null,
 *   readonly createXrLayer?: (
 *     session: import("./engine/xr-renderer.js").XrRenderSessionLike,
 *     gl: WebGL2RenderingContext,
 *   ) => import("./engine/xr-renderer.js").XrWebGlLayerLike,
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
    const initialGain = parseGainPercent(the("gain") ?? "35");
    await the.boot({
        namespace: "plurnk-xr",
        persistKeys: ["audio-muted", "visibility"],
    });

    if (the("audio-muted") === null) {
        the("audio-muted", "false");
    }
    const initialMuted = the("audio-muted") === "true";

    const audio = createSpatialAudioEngine({
        ...(env.createAudioContext ? { createAudioContext: env.createAudioContext } : {}),
        initialGain,
        initialMuted,
    });

    const resolvedVisibility = normalizeVisibility(the("visibility") ?? serverInitialVisibility);
    the("visibility", resolvedVisibility);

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

    const controllerInput = createXrControllerInput({
        topology,
        audio,
        onVisibilityChange: (nextMode) => {
            the("visibility", nextMode);
        },
        onMuteChange: (muted) => {
            the("audio-muted", muted ? "true" : "false");
        },
        onLayoutCommit: () => {
            writeStoredLayout(topology.exportLayout());
        },
    });

    const renderer = createXrConstellationRenderer({
        xr: env.xr ?? null,
        audio,
        controllerInput,
        calloutMs,
        getWorldFrame: (nowMs) => topology.project(latestWatchState, nowMs),
        ...(env.createGlContext ? { createGlContext: env.createGlContext } : {}),
        ...(env.createCalloutSurface ? { createCalloutSurface: env.createCalloutSurface } : {}),
        ...(env.createXrLayer ? { createXrLayer: env.createXrLayer } : {}),
        onSessionModeChange: (activeMode) => {
            the("xr-session", activeMode ? "active" : "idle");
        },
    });

    /**
     * @param {readonly import("./engine/watch-store.js").SalienceCue[]} [cues]
     */
    const syncWorld = (cues = []) => {
        const nowMs = Date.now();
        if (cues.length > 0) {
            topology.ingestCues(cues, nowMs);
            renderer.notifyCues(cues);
        }
        const frame = topology.project(latestWatchState, nowMs);
        audio.syncFrame(frame, cues, nowMs);
        env.onWorldFrame?.(frame, cues);
        return frame;
    };

    syncWorld();

    const vrButton = /** @type {HTMLButtonElement | null} */ ($('[data-xr-mode="immersive-vr"]'));
    const arButton = /** @type {HTMLButtonElement | null} */ ($('[data-xr-mode="immersive-ar"]'));

    const notificationsUrl = env.notificationsUrl
        ?? htmlRoot?.getAttribute("data-notifications-url")
        ?? "/notifications";

    const offClick = on("main", "click", '[data-action="enter-xr"]', (_event, button) => {
        const mode = button.getAttribute("data-xr-mode");
        if (mode === "immersive-vr" || mode === "immersive-ar") {
            void audio.unlock();
            env.onEnterXr?.(mode);
            void renderer.enterSession(mode);
        }
    });

    const offSignIn = on("main", "click", '[data-action="sign-in"]', (event) => {
        event.preventDefault();
        void beginSignInHandoff(notificationsUrl, { returnTo: "/xr/" });
    });

    const watch = env.connectWatch === false
        ? null
        : connectWatchPlane({
            notificationsUrl,
            onConnectionChange: (state) => {
                the("connection", state);
            },
            onUpdate: (outcome) => {
                latestWatchState = outcome.state;
                syncWorld(outcome.cues);
            },
        });

    const capabilities = await probeXrCapabilities(env);
    the("xr-posture", capabilities.posture);
    if (vrButton) vrButton.disabled = !capabilities.vrSupported;
    if (arButton) arButton.disabled = !capabilities.arSupported;

    return {
        posture: capabilities.posture,
        capabilities,
        topology,
        audio,
        controllerInput,
        renderer,
        saveLayout() {
            writeStoredLayout(topology.exportLayout());
        },
        /** @param {import("./engine/watch-store.js").WatchReduceOutcome} outcome */
        applyEnvelope(outcome) {
            latestWatchState = outcome.state;
            return syncWorld(outcome.cues);
        },
        dispose() {
            watch?.dispose();
            void renderer.dispose();
            void audio.dispose();
            offClick();
            offSignIn();
        },
    };
}

if (typeof window !== "undefined" && $("#xr-airlock") !== null) {
    const nav = /** @type {Navigator & { xr?: XrSystemLike }} */ (window.navigator);
    void bootLaunchShell({
        isSecureContext: window.isSecureContext,
        xr: nav.xr ?? null,
    });
}
