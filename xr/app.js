import { $, on, the } from "on_the_money";
import { probeXrPosture } from "./engine/posture.js";

/** @typedef {import("./engine/posture.js").XrSystemLike} XrSystemLike */

/**
 * {§xr-launch-shell} Boot the OTM 2D launch/monitor shell, replay persisted audio preferences,
 * and project WebXR capability state onto `<body data-xr-posture>` without coupling OTM into `xr/engine/`.
 * @param {{
 *   readonly isSecureContext: boolean,
 *   readonly xr?: XrSystemLike | null,
 *   readonly onEnterXr?: (mode: "immersive-ar" | "immersive-vr") => void,
 * }} env
 */
export async function bootLaunchShell(env) {
    await the.boot({
        namespace: "plurnk-xr",
        persistKeys: ["audio-muted", "gain"],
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
        on("main", "click", '[data-action="enter-xr"]', (_event, button) => {
            const mode = button.getAttribute("data-xr-entry");
            if (mode === "immersive-ar" || mode === "immersive-vr") {
                env.onEnterXr?.(mode);
            }
        }),
    ];

    const posture = await probeXrPosture(env);
    the("xr-posture", posture);

    return {
        posture,
        dispose() {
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
