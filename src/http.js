import { isLoopbackHost } from "@plurnk/plurnk-contracts";
import { ConfigurationError, Knob } from "@plurnk/plurnk-meta";

/**
 * @param {string | readonly string[] | undefined} raw
 * @returns {string | undefined}
 */
function firstHeader(raw) {
    return typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] : undefined;
}

/**
 * {§xr-browser-security} Resolve the effective target `Host` for a request,
 * honoring the first hop of `X-Forwarded-Host` when delivered over a loopback
 * reverse proxy and falling back to `Host` otherwise.
 * @param {import("@plurnk/plurnk-contracts").RequestHeaders | undefined} req
 * @returns {string}
 */
function resolveEffectiveRequestHost(req) {
    const rawHost = firstHeader(req?.headers?.host)?.trim() ?? "";
    const remoteAddress = req?.socket?.remoteAddress;
    const onLoopbackSocket = remoteAddress !== undefined
        ? isLoopbackHost(remoteAddress)
        : (() => {
            if (rawHost === "") return false;
            try { return isLoopbackHost(new URL(`http://${rawHost}`).hostname); }
            catch { return false; }
        })();
    if (onLoopbackSocket) {
        const forwardedHost = firstHeader(req?.headers?.["x-forwarded-host"])?.split(",", 1)[0]?.trim();
        if (forwardedHost) return forwardedHost;
    }
    return rawHost;
}

/**
 * @param {string} protocol
 * @param {string} rawAuthority
 * @returns {string | null}
 */
function normalizeAuthorityHost(protocol, rawAuthority) {
    if (rawAuthority === "") return null;
    try {
        const parsed = new URL(`${protocol}//${rawAuthority}`);
        if (
            parsed.username !== ""
            || parsed.password !== ""
            || parsed.pathname !== "/"
            || parsed.search !== ""
            || parsed.hash !== ""
        ) {
            return null;
        }
        return parsed.host.toLowerCase();
    } catch {
        return null;
    }
}

/** @param {string} value */
export const escapeHtml = (value) => value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export class RequestError extends Error {
    /** @param {number} status @param {string} message @param {ErrorOptions} [options] */
    constructor(status, message, options = {}) {
        super(message, options);
        this.status = status;
    }
}

export const DEFAULT_NOTIFICATIONS_URL = "/notifications";

/**
 * {§xr-configuration} Read and validate `PLURNK_XR_APP_NAME` (`1`–`80` chars, matching `HttpModuleSurface.label`).
 * @returns {string}
 */
export function readAppName() {
    const raw = Knob.text("PLURNK_XR_APP_NAME").trim();
    if (raw === "" || raw.length > 80 || /\p{Cc}/u.test(raw)) {
        throw new ConfigurationError(
            "PLURNK_XR_APP_NAME",
            "must be 1–80 characters without control characters",
        );
    }
    return raw;
}

/**
 * {§xr-configuration} Read and validate `PLURNK_XR_INITIAL_GAIN` (0–100) via `Knob.integer`.
 * @returns {number}
 */
export function readInitialGain() {
    const gain = Knob.integer("PLURNK_XR_INITIAL_GAIN", 0);
    if (gain > 100) {
        throw new ConfigurationError("PLURNK_XR_INITIAL_GAIN", "must be an integer between 0 and 100");
    }
    return gain;
}

/**
 * {§xr-configuration} Read and validate `PLURNK_XR_INITIAL_VISIBILITY` (`on | passive | off`).
 * @returns {"on" | "passive" | "off"}
 */
export function readInitialVisibility() {
    const raw = Knob.text("PLURNK_XR_INITIAL_VISIBILITY").trim().toLowerCase();
    if (raw !== "on" && raw !== "passive" && raw !== "off") {
        throw new ConfigurationError("PLURNK_XR_INITIAL_VISIBILITY", "must be on, passive, or off");
    }
    return raw;
}

/**
 * {§xr-configuration} Read and validate `PLURNK_XR_CALLOUT_MS` (1000–60000) via `Knob.integer`.
 * @returns {number}
 */
export function readCalloutMs() {
    const ms = Knob.integer("PLURNK_XR_CALLOUT_MS", 1000);
    if (ms > 60_000) {
        throw new ConfigurationError("PLURNK_XR_CALLOUT_MS", "must be an integer between 1000 and 60000");
    }
    return ms;
}

/**
 * {§xr-configuration} {§xr-browser-security} Validate optional `PLURNK_ACP_URL` and derive the
 * daemon `/notifications` URL and optional external HTTP origin for `connect-src`.
 * @param {string | undefined} [raw]
 * @returns {{ readonly notificationsUrl: string, readonly acpHttpOrigin: string | null }}
 */
export function parseNotificationsEndpoint(raw = process.env.PLURNK_ACP_URL) {
    const trimmed = (raw ?? "").trim();
    if (trimmed === "") {
        return { notificationsUrl: DEFAULT_NOTIFICATIONS_URL, acpHttpOrigin: null };
    }
    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
        let parsed;
        try { parsed = new URL(trimmed, "http://plurnk.local"); }
        catch { throw new ConfigurationError("PLURNK_ACP_URL", "must be a valid http(s) URL or origin-relative path"); }
        if (parsed.origin !== "http://plurnk.local" || parsed.hash !== "") {
            throw new ConfigurationError("PLURNK_ACP_URL", "must not include fragments or protocol-relative authorities");
        }
        return { notificationsUrl: DEFAULT_NOTIFICATIONS_URL, acpHttpOrigin: null };
    }
    let parsed;
    try { parsed = new URL(trimmed); }
    catch { throw new ConfigurationError("PLURNK_ACP_URL", "must be a valid http(s) URL or origin-relative path"); }
    if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:")
        || parsed.username !== ""
        || parsed.password !== ""
        || parsed.hash !== ""
    ) {
        throw new ConfigurationError("PLURNK_ACP_URL", "must use http: or https: without embedded credentials or fragments");
    }
    return {
        notificationsUrl: new URL("/notifications", parsed.origin).href,
        acpHttpOrigin: parsed.origin,
    };
}

/**
 * {§xr-browser-security} Extract an external `http(s):` OIDC issuer origin from `PLURNK_AUTH_ISSUER`
 * or the daemon credential authority face.
 * @param {unknown} face
 * @param {import("@plurnk/plurnk-contracts").RequestHeaders} [req]
 * @returns {string | null}
 */
export function resolveIssuerOrigin(face, req) {
    /** @type {unknown} */
    let candidate = null;
    if (face !== null && typeof face === "object" && "authorizationServer" in face) {
        const authServer = /** @type {{ authorizationServer?: unknown }} */ (face).authorizationServer;
        if (typeof authServer === "string" && authServer.trim() !== "") candidate = authServer;
    }
    if (candidate === null) {
        candidate = process.env.PLURNK_AUTH_ISSUER ?? "";
    }
    if (typeof candidate !== "string" || candidate.trim() === "") {
        if (face !== null && typeof face === "object" && "issuer" in face) {
            const rawIssuer = /** @type {{ issuer?: unknown }} */ (face).issuer;
            if (typeof rawIssuer === "function") {
                try { candidate = rawIssuer(req); }
                catch { candidate = null; }
            } else if (typeof rawIssuer === "string") {
                candidate = rawIssuer;
            }
        }
    }
    const trimmed = typeof candidate === "string" ? candidate.trim() : "";
    if (trimmed === "") return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        const reqHost = normalizeAuthorityHost(parsed.protocol, resolveEffectiveRequestHost(req));
        if (reqHost !== null && parsed.host.toLowerCase() === reqHost) return null;
        return parsed.origin;
    } catch {
        return null;
    }
}

/**
 * {§xr-browser-security} Compose the strict `Content-Security-Policy` for `/xr` documents.
 * @param {{ readonly acpHttpOrigin?: string | null, readonly issuerOrigin?: string | null }} [options]
 */
export function contentSecurityPolicy({ acpHttpOrigin = null, issuerOrigin = null } = {}) {
    /** @type {string[]} */
    const connectSources = ["'self'"];
    for (const source of [acpHttpOrigin, issuerOrigin]) {
        if (typeof source === "string" && source !== "" && !connectSources.includes(source)) {
            connectSources.push(source);
        }
    }
    return [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        `connect-src ${connectSources.join(" ")}`,
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ].join("; ");
}

/**
 * {§xr-browser-security} Dynamic shell, redirect, and error responses carry `Cache-Control: no-store`,
 * `Permissions-Policy: xr-spatial-tracking=(self)`, and strict security headers.
 * @param {{ readonly acpHttpOrigin?: string | null, readonly issuerOrigin?: string | null }} [options]
 */
export function privateHeadersFor(options = {}) {
    return {
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "permissions-policy": "xr-spatial-tracking=(self)",
        "content-security-policy": contentSecurityPolicy(options),
        "x-frame-options": "DENY",
    };
}

export const privateHeaders = privateHeadersFor();

/**
 * @param {Pick<import("node:http").ServerResponse, "writeHead" | "end">} res
 * @param {string} location
 * @param {import("node:http").OutgoingHttpHeaders} [headers]
 */
export function redirect(res, location, headers = privateHeaders) {
    res.writeHead(303, {
        ...headers,
        "content-length": "0",
        location,
    });
    res.end();
}
