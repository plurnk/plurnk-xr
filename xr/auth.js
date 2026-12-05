import { on } from "on_the_money";

/**
 * {§xr-watch-plane} Origin-wide zero-second-login authentication coordinator for `GET /notifications`,
 * compatible with loopback `{}`, OAuth 2.1 BFF `same-origin` cookies, and `@plurnk/plurnk-contracts/oauth`
 * (`localStorage["plurnk_oidc_grant"]`, `sessionStorage["plurnk_oidc_pkce"]`, bounded Web Locks
 * `plurnk:oauth:refresh:<origin>` cross-tab single-flight refresh, and `BroadcastChannel("plurnk_oidc_grant")`).
 */

export const OIDC_GRANT_KEY = "plurnk_oidc_grant";
export const OIDC_PKCE_KEY = "plurnk_oidc_pkce";
export const OIDC_REFRESH_LOCK_PREFIX = "plurnk:oauth:refresh:";
export const OIDC_HTTP_TIMEOUT_MS = 10_000;

const EXPIRY_MARGIN_MS = 1_000;
const PUBLIC_CLIENT_ID = "plurnk-web";
const PUBLIC_SCOPES = Object.freeze(["openid", "profile", "email"]);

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

/** @type {Set<() => void>} */
const grantListeners = new Set();
/** @type {Map<string, Promise<StoredOidcGrant | null>>} */
const refreshInFlight = new Map();
/** @type {BroadcastChannel | null} */
let grantChannel = null;
let storageSubscribed = false;
let lifecycleSubscribed = false;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * @param {number} timeoutMs
 * @returns {{ readonly signal: AbortSignal, readonly cleanup: () => void }}
 */
function createDeadline(timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort(new DOMException(`OIDC request timed out after ${timeoutMs}ms`, "TimeoutError"));
    }, timeoutMs);
    if (isRecord(timer) && "unref" in timer && typeof timer.unref === "function") {
        timer.unref();
    }
    return {
        signal: controller.signal,
        cleanup() {
            clearTimeout(timer);
        },
    };
}

/**
 * Pure-JS `AbortSignal` race backstop so unresponsive mocks or sockets cannot stall callers after abort.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal | undefined} signal
 * @param {(reason: unknown) => void} [onAbort]
 * @returns {Promise<T>}
 */
function raceAbort(promise, signal, onAbort) {
    if (!signal) return promise;
    if (signal.aborted) {
        const reason = signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
        onAbort?.(reason);
        return Promise.reject(reason);
    }
    return new Promise((resolve, reject) => {
        const offAbort = on.target(
            signal,
            "abort",
            () => {
                const reason = signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
                onAbort?.(reason);
                reject(reason);
            },
            { once: true },
        );
        promise.then(
            (value) => {
                offAbort();
                resolve(value);
            },
            (error) => {
                offAbort();
                reject(error);
            },
        );
    });
}

/**
 * Bound both `fetch` response headers and `response.json()` body consumption under `deadlineSignal`.
 * @param {string} url
 * @param {RequestInit} init
 * @param {typeof globalThis.fetch} fetchImpl
 * @param {AbortSignal} deadlineSignal
 * @returns {Promise<{ readonly ok: boolean, readonly status: number, readonly body: unknown }>}
 */
async function boundedFetchJson(url, init, fetchImpl, deadlineSignal) {
    const response = await raceAbort(
        fetchImpl(url, { ...init, signal: deadlineSignal }),
        deadlineSignal,
    );
    if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return { ok: false, status: response.status, body: null };
    }
    const body = await raceAbort(
        response.json(),
        deadlineSignal,
        (reason) => {
            void response.body?.cancel(reason).catch(() => {});
        },
    );
    return { ok: true, status: response.status, body };
}

/**
 * @param {"localStorage" | "sessionStorage"} target
 * @returns {Storage | null}
 */
function getStorage(target) {
    try {
        return typeof window !== "undefined" ? (window[target] ?? null) : null;
    } catch {
        return null;
    }
}

function closeGrantChannel() {
    if (grantChannel === null) return;
    try {
        grantChannel.close();
    } catch {
        // Ignore already-closed channel errors.
    }
    grantChannel = null;
}

function ensurePageLifecycleListeners() {
    if (lifecycleSubscribed || typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return;
    }
    lifecycleSubscribed = true;
    on.target(window, "pagehide", () => {
        closeGrantChannel();
    });
    on.target(window, "pageshow", (event) => {
        if (/** @type {{ persisted?: boolean }} */ (event).persisted && grantListeners.size > 0) {
            ensureGrantChannel();
        }
    });
}

function ensureGrantChannel() {
    if (grantChannel !== null) return grantChannel;
    if (typeof window === "undefined" || typeof BroadcastChannel !== "function") return null;
    ensurePageLifecycleListeners();
    try {
        const channel = new BroadcastChannel(OIDC_GRANT_KEY);
        if ("unref" in channel && typeof channel.unref === "function") {
            channel.unref();
        }
        on.target(channel, "message", () => {
            notifyGrantListeners(false);
        });
        grantChannel = channel;
    } catch {
        grantChannel = null;
    }
    return grantChannel;
}

function ensureWindowStorageListener() {
    if (storageSubscribed || typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return;
    }
    storageSubscribed = true;
    on.target(window, "storage", (event) => {
        const key = /** @type {{ key?: string | null }} */ (event).key;
        if (key === undefined || key === null || key === OIDC_GRANT_KEY) {
            notifyGrantListeners(false);
        }
    });
}

/** @param {boolean} broadcast */
function notifyGrantListeners(broadcast) {
    if (broadcast) {
        const channel = ensureGrantChannel();
        try {
            channel?.postMessage("grant-changed");
        } catch {
            // Ignore BroadcastChannel delivery errors.
        }
    }
    for (const listener of grantListeners) listener();
}

/**
 * @typedef {{
 *   request: <T>(
 *     name: string,
 *     optionsOrCallback: { signal?: AbortSignal } | (() => Promise<T>),
 *     maybeCallback?: () => Promise<T>,
 *   ) => Promise<T>,
 * }} RefreshLockManager
 */

/**
 * @returns {RefreshLockManager | null}
 */
function resolveRefreshLocks() {
    try {
        const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
        return isRecord(locks) && typeof locks.request === "function"
            ? /** @type {RefreshLockManager} */ (/** @type {unknown} */ (locks))
            : null;
    } catch {
        return null;
    }
}

/**
 * @param {RefreshLockManager} locks
 */
function supportsLockOptionsObject(locks) {
    return (typeof globalThis.LockManager === "function" && locks instanceof globalThis.LockManager)
        || locks.request.length >= 3;
}

/**
 * Select the bearer token from an OAuth 2.1 / OIDC token response:
 * prefers `access_token` when it is a 3-part JWT or `id_token` is absent, otherwise falls back to `id_token`.
 * @param {Record<string, unknown>} payload
 * @returns {string | null}
 */
export function selectOidcBearerToken(payload) {
    const access = typeof payload.access_token === "string" && payload.access_token.trim() !== ""
        ? payload.access_token.trim()
        : null;
    const idToken = typeof payload.id_token === "string" && payload.id_token.trim() !== ""
        ? payload.id_token.trim()
        : null;
    if (access !== null && (access.split(".").length === 3 || idToken === null)) {
        return access;
    }
    return idToken;
}

/**
 * @param {string} accessToken
 * @returns {number | null}
 */
function parseJwtExpiresAt(accessToken) {
    const parts = accessToken.split(".");
    if (parts.length !== 3 || parts[1] === "") return null;
    try {
        const normalized = parts[1].replaceAll("-", "+").replaceAll("_", "/");
        const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        if (!isRecord(decoded) || typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp) || decoded.exp <= 0) {
            return null;
        }
        return Math.floor(decoded.exp * 1000);
    } catch {
        return null;
    }
}

/**
 * @param {unknown} expiresIn
 * @param {string} accessToken
 * @returns {number | undefined}
 */
function resolveTokenExpiresAt(expiresIn, accessToken) {
    const seconds = typeof expiresIn === "number"
        ? expiresIn
        : typeof expiresIn === "string" && expiresIn.trim() !== ""
            ? Number(expiresIn)
            : Number.NaN;
    if (Number.isFinite(seconds) && seconds > 0) {
        return Date.now() + Math.floor(seconds * 1000);
    }
    const jwtExp = parseJwtExpiresAt(accessToken);
    return jwtExp !== null ? jwtExp : undefined;
}

/**
 * @param {string} targetOrigin
 * @returns {StoredOidcGrant | null}
 */
export function readMatchingOidcGrant(targetOrigin) {
    const raw = getStorage("localStorage")?.getItem(OIDC_GRANT_KEY) ?? null;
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
            ...(typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt)
                ? { expiresAt: parsed.expiresAt }
                : {}),
        };
    } catch {
        return null;
    }
}

function clearStoredOidcState() {
    const storage = getStorage("localStorage");
    const hadGrant = storage?.getItem(OIDC_GRANT_KEY) !== null;
    try {
        storage?.removeItem(OIDC_GRANT_KEY);
        getStorage("sessionStorage")?.removeItem(OIDC_PKCE_KEY);
    } catch {
        // Ignore storage restrictions.
    }
    if (hadGrant) notifyGrantListeners(true);
}

/**
 * @param {StoredOidcGrant} grant
 */
function writeStoredOidcGrant(grant) {
    try {
        getStorage("localStorage")?.setItem(OIDC_GRANT_KEY, JSON.stringify(grant));
    } catch {
        // Storage quota/privacy mode: still notify in-memory listeners.
    }
    notifyGrantListeners(true);
}

/**
 * Exchange a `refresh_token` under single-flight + bounded Web Locks (`plurnk:oauth:refresh:<origin>`)
 * coordination so `/` (`plurnk-web`) and `/xr/` never race rotated refresh tokens or deadlock across tabs.
 * @param {StoredOidcGrant} grant
 * @param {AbortSignal} [callerSignal]
 * @param {{
 *   readonly fetchImpl?: typeof globalThis.fetch,
 *   readonly timeoutMs?: number,
 * }} [options]
 * @returns {Promise<StoredOidcGrant | null>}
 */
function performRefresh(grant, callerSignal, options = {}) {
    if (callerSignal?.aborted) return Promise.reject(callerSignal.reason);
    if (!grant.refreshToken || !grant.tokenEndpoint || !grant.clientId) return Promise.resolve(null);
    const {
        fetchImpl = globalThis.fetch,
        timeoutMs = OIDC_HTTP_TIMEOUT_MS,
    } = options;
    const staleRefresh = grant.refreshToken;
    const staleAccess = grant.accessToken;
    const origin = grant.acpOrigin;
    const flightKey = `${origin}:${staleRefresh}`;
    let flight = refreshInFlight.get(flightKey);

    if (!flight) {
        const flightDeadline = createDeadline(timeoutMs);
        const executeRefresh = async () => {
            if (flightDeadline.signal.aborted) return null;
            const latest = readMatchingOidcGrant(origin);
            if (latest !== null) {
                const rotated = latest.accessToken !== staleAccess || latest.refreshToken !== staleRefresh;
                const valid = latest.expiresAt === undefined || Date.now() + EXPIRY_MARGIN_MS < latest.expiresAt;
                if (rotated && valid) return latest;
            }
            if (latest === null && (getStorage("localStorage")?.getItem(OIDC_GRANT_KEY) ?? null) === null) {
                return null;
            }
            const activeGrant = latest ?? grant;
            if (!activeGrant.refreshToken || !activeGrant.tokenEndpoint || !activeGrant.clientId) {
                return null;
            }

            try {
                const body = new URLSearchParams({
                    grant_type: "refresh_token",
                    refresh_token: activeGrant.refreshToken,
                    client_id: activeGrant.clientId,
                });
                const res = await boundedFetchJson(
                    activeGrant.tokenEndpoint,
                    {
                        method: "POST",
                        headers: {
                            accept: "application/json",
                            "content-type": "application/x-www-form-urlencoded",
                        },
                        body,
                        cache: "no-store",
                    },
                    fetchImpl,
                    flightDeadline.signal,
                );
                if (!res.ok) {
                    if (res.status === 400 || res.status === 401) clearStoredOidcState();
                    return null;
                }
                const payload = res.body;
                if (!isRecord(payload)) return null;
                const accessToken = selectOidcBearerToken(payload);
                if (accessToken === null) return null;
                const expiresAt = resolveTokenExpiresAt(payload.expires_in, accessToken);
                const nextRefresh = typeof payload.refresh_token === "string" && payload.refresh_token.trim() !== ""
                    ? payload.refresh_token.trim()
                    : activeGrant.refreshToken;
                /** @type {StoredOidcGrant} */
                const updated = {
                    ...activeGrant,
                    accessToken,
                    ...(nextRefresh ? { refreshToken: nextRefresh } : {}),
                    ...(expiresAt !== undefined ? { expiresAt } : {}),
                };
                writeStoredOidcGrant(updated);
                return updated;
            } catch {
                return null;
            }
        };

        const locks = resolveRefreshLocks();
        const lockName = `${OIDC_REFRESH_LOCK_PREFIX}${origin}`;
        const runLocked = () => {
            if (locks === null) return executeRefresh();
            if (supportsLockOptionsObject(locks)) {
                return raceAbort(
                    locks.request(lockName, { signal: flightDeadline.signal }, executeRefresh),
                    flightDeadline.signal,
                );
            }
            return raceAbort(locks.request(lockName, executeRefresh), flightDeadline.signal);
        };

        flight = runLocked()
            .catch(() => null)
            .finally(() => {
                flightDeadline.cleanup();
                refreshInFlight.delete(flightKey);
            });
        refreshInFlight.set(flightKey, flight);
    }

    return raceAbort(flight, callerSignal);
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
 * @param {{
 *   readonly fetchImpl?: typeof globalThis.fetch,
 *   readonly timeoutMs?: number,
 * }} [options]
 * @returns {Promise<Record<string, string>>}
 */
export async function resolveWatchHeaders(notificationsUrl, signal, options) {
    signal?.throwIfAborted();
    const targetOrigin = resolveNotificationsOrigin(notificationsUrl);
    const grant = readMatchingOidcGrant(targetOrigin);
    if (!grant) return {};

    const expired = typeof grant.expiresAt === "number" && Date.now() + EXPIRY_MARGIN_MS >= grant.expiresAt;
    if (!expired) {
        return { Authorization: `Bearer ${grant.accessToken}` };
    }

    if (!grant.refreshToken) {
        clearStoredOidcState();
        return {};
    }

    const refreshed = await performRefresh(grant, signal, options);
    signal?.throwIfAborted();
    return refreshed ? { Authorization: `Bearer ${refreshed.accessToken}` } : {};
}

/**
 * Attempt an explicit OIDC `refresh_token` exchange after an unexpected `401` on `GET /notifications`.
 * @param {string} notificationsUrl
 * @param {{
 *   readonly fetchImpl?: typeof globalThis.fetch,
 *   readonly timeoutMs?: number,
 * }} [options]
 * @returns {Promise<boolean>}
 */
export async function tryRefreshAfterUnauthorized(notificationsUrl, options) {
    const targetOrigin = resolveNotificationsOrigin(notificationsUrl);
    const grant = readMatchingOidcGrant(targetOrigin);
    if (!grant) return false;
    const refreshed = await performRefresh(grant, undefined, options).catch(() => null);
    return refreshed !== null;
}

/** @param {Uint8Array} bytes */
function toBase64Url(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** @param {string} urlStr */
function isAllowedOAuthUrl(urlStr) {
    try {
        const parsed = new URL(urlStr);
        if (parsed.username !== "" || parsed.password !== "") return false;
        if (parsed.protocol === "https:") return true;
        return parsed.protocol === "http:" && (
            parsed.hostname === "127.0.0.1"
            || parsed.hostname === "localhost"
            || parsed.hostname === "::1"
            || parsed.hostname === "[::1]"
        );
    } catch {
        return false;
    }
}

/**
 * {§xr-watch-plane} Initiate PKCE S256 sign-in against `/.well-known/oauth-protected-resource`
 * (returning to `/xr/` via `/auth/callback`), falling back cleanly to `/` under BFF/cookie setups.
 * @param {string} notificationsUrl
 * @param {{
 *   readonly returnTo?: string,
 *   readonly fetchImpl?: typeof globalThis.fetch,
 *   readonly timeoutMs?: number,
 *   readonly navigate?: (url: string) => void,
 * }} [options]
 * @returns {Promise<string>}
 */
export async function beginSignInHandoff(notificationsUrl, options = {}) {
    const {
        returnTo = "/xr/",
        fetchImpl = globalThis.fetch,
        timeoutMs = OIDC_HTTP_TIMEOUT_MS,
        navigate = (url) => {
            if (typeof window !== "undefined") window.location.assign(url);
        },
    } = options;

    const acpOrigin = resolveNotificationsOrigin(notificationsUrl);
    const webOrigin = typeof window !== "undefined" ? window.location.origin : acpOrigin;
    const handoffDeadline = createDeadline(timeoutMs);

    try {
        const prmRes = await boundedFetchJson(
            `${acpOrigin}/.well-known/oauth-protected-resource`,
            {
                headers: { accept: "application/json" },
                cache: "no-store",
            },
            fetchImpl,
            handoffDeadline.signal,
        );
        if (prmRes.ok) {
            const prm = prmRes.body;
            const servers = isRecord(prm) && Array.isArray(prm.authorization_servers)
                ? prm.authorization_servers.filter((s) => typeof s === "string" && isAllowedOAuthUrl(s))
                : [];
            const issuer = servers[0];
            if (typeof issuer === "string") {
                const parsedIssuer = new URL(issuer);
                const cleanPath = parsedIssuer.pathname.replace(/\/+$/u, "");
                const candidateUrls = cleanPath === ""
                    ? [
                        `${parsedIssuer.origin}/.well-known/oauth-authorization-server`,
                        `${parsedIssuer.origin}/.well-known/openid-configuration`,
                    ]
                    : [
                        `${parsedIssuer.origin}/.well-known/oauth-authorization-server${cleanPath}`,
                        `${parsedIssuer.origin}${cleanPath}/.well-known/openid-configuration`,
                    ];

                for (const metaUrl of candidateUrls) {
                    const asRes = await boundedFetchJson(
                        metaUrl,
                        {
                            headers: { accept: "application/json" },
                            cache: "no-store",
                        },
                        fetchImpl,
                        handoffDeadline.signal,
                    );
                    if (!asRes.ok) continue;
                    const asMeta = asRes.body;
                    if (
                        !isRecord(asMeta)
                        || typeof asMeta.issuer !== "string"
                        || asMeta.issuer.replace(/\/+$/u, "") !== issuer.replace(/\/+$/u, "")
                        || typeof asMeta.authorization_endpoint !== "string"
                        || typeof asMeta.token_endpoint !== "string"
                        || !isAllowedOAuthUrl(asMeta.authorization_endpoint)
                        || !isAllowedOAuthUrl(asMeta.token_endpoint)
                    ) {
                        continue;
                    }

                    const verifierBytes = new Uint8Array(32);
                    globalThis.crypto.getRandomValues(verifierBytes);
                    const verifier = toBase64Url(verifierBytes);
                    const stateBytes = new Uint8Array(24);
                    globalThis.crypto.getRandomValues(stateBytes);
                    const state = toBase64Url(stateBytes);
                    const challengeBuf = await globalThis.crypto.subtle.digest(
                        "SHA-256",
                        new TextEncoder().encode(verifier),
                    );
                    const challenge = toBase64Url(new Uint8Array(challengeBuf));

                    const clientId = isRecord(prm) && typeof prm.client_id === "string" && prm.client_id !== ""
                        ? prm.client_id
                        : PUBLIC_CLIENT_ID;
                    const redirectUri = isRecord(prm) && typeof prm.redirect_uri === "string" && prm.redirect_uri !== ""
                        ? prm.redirect_uri
                        : new URL("/auth/callback", webOrigin).href;
                    const scopes = isRecord(prm) && Array.isArray(prm.scopes_supported) && prm.scopes_supported.length > 0
                        ? prm.scopes_supported.filter((s) => typeof s === "string" && s !== "")
                        : PUBLIC_SCOPES;

                    getStorage("sessionStorage")?.setItem(OIDC_PKCE_KEY, JSON.stringify({
                        state,
                        verifier,
                        returnTo,
                        acpOrigin,
                        issuer,
                        clientId,
                        tokenEndpoint: asMeta.token_endpoint,
                        redirectUri,
                        createdAt: Date.now(),
                    }));

                    const authUrl = new URL(asMeta.authorization_endpoint);
                    authUrl.searchParams.set("response_type", "code");
                    authUrl.searchParams.set("client_id", clientId);
                    authUrl.searchParams.set("redirect_uri", redirectUri);
                    authUrl.searchParams.set("code_challenge", challenge);
                    authUrl.searchParams.set("code_challenge_method", "S256");
                    authUrl.searchParams.set("state", state);
                    authUrl.searchParams.set("scope", scopes.join(" "));

                    navigate(authUrl.href);
                    return authUrl.href;
                }
            }
        }
    } catch {
        // Fall through to root `/` sign-in handoff.
    } finally {
        handoffDeadline.cleanup();
    }

    navigate("/");
    return "/";
}

/**
 * Subscribe to cross-tab changes on `localStorage["plurnk_oidc_grant"]` via `BroadcastChannel` and `storage`.
 * @param {() => void} handler
 * @returns {() => void}
 */
export function onOidcGrantStorageChange(handler) {
    ensureWindowStorageListener();
    ensureGrantChannel();
    grantListeners.add(handler);
    return () => {
        grantListeners.delete(handler);
        if (grantListeners.size === 0) {
            closeGrantChannel();
        }
    };
}
