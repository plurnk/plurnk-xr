/**
 * {§xr-spatial-topology} Equal-luminance OKLCH workspace identity palette (`L = 0.74, C = 0.155`)
 * paired 1:1 with harmonic timbre slots (`0..7`). Alarm amber (`75°`) and failure crimson (`25°`)
 * are strictly excluded from workspace identity and reserved for semantic gate/error states.
 */

/**
 * @typedef {{
 *   readonly slot: number,
 *   readonly name: string,
 *   readonly hueDeg: number,
 *   readonly lightness: number,
 *   readonly chroma: number,
 *   readonly css: string,
 *   readonly rgb: readonly [number, number, number],
 * }} PaletteSwatch
 */

const DEG_TO_RAD = Math.PI / 180;

/** @param {number} value */
const clamp01 = (value) => (value <= 0 ? 0 : value >= 1 ? 1 : value);

/**
 * Convert linear-light sRGB channel to gamma-encoded sRGB `[0, 1]`.
 * @param {number} linear
 */
function linearToSrgbChannel(linear) {
    const clamped = clamp01(linear);
    return clamped <= 0.0031308
        ? 12.92 * clamped
        : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

/**
 * Convert OKLCH `(L, C, hueDeg)` to gamma-encoded sRGB `[r, g, b]` floats in `[0, 1]`.
 * @param {number} lightness
 * @param {number} chroma
 * @param {number} hueDeg
 * @returns {readonly [number, number, number]}
 */
export function oklchToSrgb(lightness, chroma, hueDeg) {
    const hRad = hueDeg * DEG_TO_RAD;
    const a = chroma * Math.cos(hRad);
    const b = chroma * Math.sin(hRad);

    const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
    const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b;
    const sPrime = lightness - 0.0894841775 * a - 1.2914855480 * b;

    const l = lPrime ** 3;
    const m = mPrime ** 3;
    const s = sPrime ** 3;

    const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    return Object.freeze([
        Math.round(linearToSrgbChannel(rLin) * 10_000) / 10_000,
        Math.round(linearToSrgbChannel(gLin) * 10_000) / 10_000,
        Math.round(linearToSrgbChannel(bLin) * 10_000) / 10_000,
    ]);
}

/**
 * @param {number} slot
 * @param {string} name
 * @param {number} lightness
 * @param {number} chroma
 * @param {number} hueDeg
 * @returns {PaletteSwatch}
 */
function makeSwatch(slot, name, lightness, chroma, hueDeg) {
    return Object.freeze({
        slot,
        name,
        hueDeg,
        lightness,
        chroma,
        css: `oklch(${lightness} ${chroma} ${hueDeg})`,
        rgb: oklchToSrgb(lightness, chroma, hueDeg),
    });
}

const WORKSPACE_LIGHTNESS = 0.74;
const WORKSPACE_CHROMA = 0.155;

/** @type {readonly PaletteSwatch[]} */
export const WORKSPACE_PALETTE = Object.freeze([
    makeSwatch(0, "teal", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 185),
    makeSwatch(1, "azure", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 245),
    makeSwatch(2, "emerald", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 150),
    makeSwatch(3, "violet", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 295),
    makeSwatch(4, "cyan", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 212),
    makeSwatch(5, "magenta", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 332),
    makeSwatch(6, "mint", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 168),
    makeSwatch(7, "indigo", WORKSPACE_LIGHTNESS, WORKSPACE_CHROMA, 268),
]);

export const SEMANTIC_PALETTE = Object.freeze({
    gate: makeSwatch(-1, "amber", 0.79, 0.165, 75),
    failed: makeSwatch(-2, "crimson", 0.65, 0.2, 25),
});

/**
 * {§xr-spatial-topology} Deterministically assign a workspace its equal-luminance OKLCH swatch
 * and matching harmonic timbre slot (`0..7`) from its durable `workspaceId`.
 * @param {number} workspaceId
 * @returns {PaletteSwatch}
 */
export function workspacePaletteFor(workspaceId) {
    const normalized = Number.isFinite(workspaceId) && workspaceId >= 1
        ? Math.trunc(workspaceId) - 1
        : Math.abs(Math.trunc(workspaceId || 0));
    return WORKSPACE_PALETTE[normalized % WORKSPACE_PALETTE.length];
}
