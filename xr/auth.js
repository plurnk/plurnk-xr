import { on } from "on_the_money";

/**
 * {§xr-watch-plane} Reuse daemon authentication postures on `GET /notifications`
 * (loopback `{}`, BFF `same-origin` cookies, and shared same-origin `plurnk_oidc_grant`
 * Bearer tokens with silent `refresh_token` renewal) without hosting a second login flow.
 */

export const OIDC_GRANT_KEY = "plurnk_oidc_grant";
const EXPIRY_MARGIN_MS = 5_000;

/**
 * @typedef {{
 *   readonly acpOrigin: string,
 *   readonly issuer?: string,
 *   readonly clientId?: string,
 *   readonly tokenEndpoint?: string,
 *   readonly accessToken: string,
 *   readonly refreshToken?: string,
 *   readonly expiresAt?: number,
 * }} StoredOidcGrant
 */

/** @type {Map<string, Promise<StoredOidcGrant | null>>} */
const refreshByOrigin = new Map();

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @returns {Storage | null} */
function getLocalStorage() {
    try {
        return typeof window !== "undefined" ? (window.localStorage ?? null) : null;
    } catch {
        return null;
    }
}

/**
 * @param {string} targetOrigin
 * @returns {StoredOidcGrant | null}
 */
export function readMatchingOidcGrant(targetOrigin) {
    const raw = getLocalStorage()?.getItem(OIDC_GRANT_KEY) ?? null;
    if (raw === null) return null;
    try {
        const parsed = JSON.parse(raw);
        if (!isRecord(parsed)) return null;
        if (typeof parsed.acpOrigin !== "string" || typeof parsed.accessToken !== "string") return null;
        if (parsed.acpOrigin !== targetOrigin || parsed.accessToken.trim() === "") return null;
        return {
            acpOrigin: parsed.acpOrigin,
            accessToken: parsed.accessToken,
            ...(typeof parsed.issuer === "string" ? { issuer: parsed.issuer } : {}),
            ...(typeof parsed.clientId === "string" ? { clientId: parsed.clientId } : {}),
            ...(typeof parsed.tokenEndpoint === "string" ? { tokenEndpoint: parsed.tokenEndpoint } : {}),
            ...(typeof parsed.refreshToken === "string" ? { refreshToken: parsed.refreshToken } : {}),
            ...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
        };
    } catch {
        return null;
    }
}

/**
 * @param {StoredOidcGrant} grant
 * @param {AbortSignal} [signal]
 * @returns {Promise<StoredOidcGrant | null>}
 */
async function performRefresh(grant, signal) {
    if (!grant.refreshToken || !grant.tokenEndpoint || !grant.clientId) return null;
    const existing = refreshByOrigin.get(grant.acpOrigin);
    if (existing) return await existing;

    const task = (async () => {
        try {
            const body = new URLSearchParams({
                grant_type: "refresh_token",
                refresh_token: grant.refreshToken ?? "",
                client_id: grant.clientId ?? "",
            });
            const res = await fetch(grant.tokenEndpoint ?? "", {
                method: "POST",
                headers: {
                    accept: "application/json",
                    "content-type": "application/x-www-form-urlencoded",
                },
                body,
                cache: "no-store",
                signal,
            });
            if (!res.ok) return null;
            const payload = await res.json();
            if (!isRecord(payload) || typeof payload.access_token !== "string" || payload.access_token.trim() === "") {
                return null;
            }
            /** @type {StoredOidcGrant} */
            const updated = {
                ...grant,
                accessToken: payload.access_token,
                ...(typeof payload.refresh_token === "string" && payload.refresh_token !== ""
                    ? { refreshToken: payload.refresh_token }
                    : {}),
                ...(typeof payload.expires_in === "number" && payload.expires_in > 0
                    ? { expiresAt: Date.now() + payload.expires_in * 1000 }
                    : {}),
            };
            try {
                getLocalStorage()?.setItem(OIDC_GRANT_KEY, JSON.stringify(updated));
            } catch {
                // Storage quota/privacy mode: still return refreshed in-memory grant.
            }
            return updated;
        } catch {
            return null;
        } finally {
            refreshByOrigin.delete(grant.acpOrigin);
        }
    })();

    refreshByOrigin.set(grant.acpOrigin, task);
    return await task;
}

/**
 * Resolve the origin of `notificationsUrl` against the current browser page.
 * @param {string} notificationsUrl
 */
export function resolveNotificationsOrigin(notificationsUrl) {
    const base = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:1066";
    return new URL(notificationsUrl, base).origin;
}

/**
 * Resolve optional `Authorization: Bearer <token>` headers for `GET /notifications`.
 * Loopback and cookie-authenticated deployments return `{}` with zero network preflight.
 * @param {string} notificationsUrl
 * @param {AbortSignal} [signal]
 * @returns {Promise<Record<string, string>>}
 */
export async function resolveWatchHeaders(notificationsUrl, signal) {
    signal?.throwIfAborted();
    const targetOrigin = resolveNotificationsOrigin(notificationsUrl);
    const grant = readMatchingOidcGrant(targetOrigin);
    if (!grant) return {};

    const expired = typeof grant.expiresAt === "number" && Date.now() + EXPIRY_MARGIN_MS >= grant.expiresAt;
    if (!expired) {
        return { Authorization: `Bearer ${grant.accessToken}` };
    }

    const refreshed = await performRefresh(grant, signal);
    signal?.throwIfAborted();
    return refreshed ? { Authorization: `Bearer ${refreshed.accessToken}` } : {};
}

/**
 * Attempt an explicit OIDC `refresh_token` exchange after an unexpected `401` on `GET /notifications`.
 * @param {string} notificationsUrl
 * @returns {Promise<boolean>}
 */
export async function tryRefreshAfterUnauthorized(notificationsUrl) {
    const targetOrigin = resolveNotificationsOrigin(notificationsUrl);
    const grant = readMatchingOidcGrant(targetOrigin);
    if (!grant) return false;
    const refreshed = await performRefresh(grant);
    return refreshed !== null;
}

/**
 * Subscribe to cross-tab changes on `localStorage["plurnk_oidc_grant"]`.
 * @param {() => void} handler
 * @returns {() => void}
 */
export function onOidcGrantStorageChange(handler) {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return () => {};
    }
    return on.target(window, "storage", (event) => {
        const key = /** @type {{ key?: string | null }} */ (event).key;
        if (key === undefined || key === null || key === OIDC_GRANT_KEY) {
            handler();
        }
    });
}
