/**
 * @typedef {"immersive-ar" | "immersive-vr" | "2d" | "2d-insecure"} XrPostureMode
 */

/**
 * @typedef {{
 *   isSessionSupported?: (mode: "immersive-ar" | "immersive-vr") => Promise<boolean>,
 * }} XrSystemLike
 */

/**
 * {§xr-browser-security} {§xr-launch-shell} Resolve the progressive platform cascade
 * (`immersive-ar` -> `immersive-vr` -> `2d` / `2d-insecure`) inside pure DOM-free engine code.
 * @param {{ readonly isSecureContext: boolean, readonly xr?: XrSystemLike | null }} env
 * @returns {Promise<XrPostureMode>}
 */
export async function probeXrPosture({ isSecureContext, xr = null }) {
    if (!isSecureContext) return "2d-insecure";

    if (xr !== null && typeof xr === "object" && typeof xr.isSessionSupported === "function") {
        const arSupported = await Promise.resolve(xr.isSessionSupported("immersive-ar")).catch(() => false);
        if (arSupported) return "immersive-ar";

        const vrSupported = await Promise.resolve(xr.isSessionSupported("immersive-vr")).catch(() => false);
        if (vrSupported) return "immersive-vr";
    }

    return "2d";
}
