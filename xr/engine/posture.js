/**
 * @typedef {"immersive-ar" | "immersive-vr" | "2d" | "2d-insecure"} XrPostureMode
 */

/**
 * @typedef {{
 *   isSessionSupported?: (mode: "immersive-ar" | "immersive-vr") => Promise<boolean>,
 *   requestSession?: (
 *     mode: "immersive-ar" | "immersive-vr",
 *     options?: { readonly optionalFeatures?: readonly string[] },
 *   ) => Promise<unknown>,
 * }} XrSystemLike
 */

/**
 * @typedef {{
 *   readonly posture: XrPostureMode,
 *   readonly vrSupported: boolean,
 *   readonly arSupported: boolean,
 * }} XrCapabilityReport
 */

/**
 * {§xr-browser-security} {§xr-launch-shell} Probe both `immersive-vr` and `immersive-ar`
 * capabilities independently inside pure DOM-free engine code while enforcing Secure Context first.
 * @param {{ readonly isSecureContext: boolean, readonly xr?: XrSystemLike | null }} env
 * @returns {Promise<XrCapabilityReport>}
 */
export async function probeXrCapabilities({ isSecureContext, xr = null }) {
    if (!isSecureContext) {
        return Object.freeze({
            posture: "2d-insecure",
            vrSupported: false,
            arSupported: false,
        });
    }

    if (xr !== null && typeof xr === "object" && typeof xr.isSessionSupported === "function") {
        const [arSupported, vrSupported] = await Promise.all([
            Promise.resolve(xr.isSessionSupported("immersive-ar")).then(Boolean, () => false),
            Promise.resolve(xr.isSessionSupported("immersive-vr")).then(Boolean, () => false),
        ]);
        const posture = arSupported ? "immersive-ar" : vrSupported ? "immersive-vr" : "2d";
        return Object.freeze({
            posture,
            vrSupported,
            arSupported,
        });
    }

    return Object.freeze({
        posture: "2d",
        vrSupported: false,
        arSupported: false,
    });
}

/**
 * {§xr-browser-security} {§xr-launch-shell} Resolve the primary platform posture cascade
 * (`immersive-ar` -> `immersive-vr` -> `2d` / `2d-insecure`).
 * @param {{ readonly isSecureContext: boolean, readonly xr?: XrSystemLike | null }} env
 * @returns {Promise<XrPostureMode>}
 */
export async function probeXrPosture(env) {
    const report = await probeXrCapabilities(env);
    return report.posture;
}
