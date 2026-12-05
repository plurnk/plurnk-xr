import { on } from "on_the_money";
import { sse } from "on_the_money/live";
import {
    onOidcGrantStorageChange,
    resolveWatchHeaders,
    tryRefreshAfterUnauthorized,
} from "./auth.js";
import {
    createWatchState,
    isRecord,
    reduceWatchEnvelope,
    WATCH_STREAM_EVENTS,
} from "./engine/watch-store.js";

/** @typedef {"connecting" | "connected" | "disconnected" | "signed-out"} WatchConnectionState */

/**
 * {§xr-watch-plane} Connect to the daemon `GET /notifications` Watch Plane SSE stream,
 * maintaining homomorphic `WatchState`, re-dialing cleanly when `resyncRequired` fires,
 * and failing closed to `signed-out` on unrecoverable `401`/`403` responses.
 * @param {{
 *   readonly notificationsUrl: string,
 *   readonly onConnectionChange?: (state: WatchConnectionState) => void,
 *   readonly onUpdate?: (outcome: import("./engine/watch-store.js").WatchReduceOutcome) => void,
 * }} options
 */
export function connectWatchPlane({ notificationsUrl, onConnectionChange, onUpdate }) {
    let watchState = createWatchState();
    /** @type {WatchConnectionState} */
    let connection = "connecting";
    /** @type {{ close: () => void } | null} */
    let stream = null;
    let disposed = false;
    let attemptedUnauthorizedRefresh = false;

    /** @param {WatchConnectionState} next */
    const setConnection = (next) => {
        if (disposed || connection === next) return;
        connection = next;
        onConnectionChange?.(next);
    };

    const startStream = () => {
        stream?.close();
        stream = null;
        if (disposed) return;
        setConnection("connecting");

        const instance = sse(notificationsUrl, {
            types: [...WATCH_STREAM_EVENTS],
            headers: (signal) => resolveWatchHeaders(notificationsUrl, signal),
            onUp: () => {
                if (disposed || stream !== instance) return;
                attemptedUnauthorizedRefresh = false;
                setConnection("connected");
            },
            onMessage: (_type, payload) => {
                if (disposed || stream !== instance) return;
                if (!isRecord(payload) || typeof payload.event !== "string" || !isRecord(payload.data)) {
                    instance.close();
                    setConnection("disconnected");
                    return;
                }
                if (payload.event === "service/hibernating") {
                    instance.close();
                    stream = null;
                    setConnection("disconnected");
                    return;
                }
                const outcome = reduceWatchEnvelope(watchState, payload);
                watchState = outcome.state;
                if (outcome.resyncRequired) {
                    // Fresh sse() instance clears Last-Event-ID so the daemon emits notifications/snapshot.
                    startStream();
                    return;
                }
                onUpdate?.(outcome);
            },
            onError: (error) => {
                if (disposed || stream !== instance) return;
                const status = Reflect.get(Object(error), "status");
                if (status === 401 || status === 403) {
                    instance.close();
                    if (status === 401 && !attemptedUnauthorizedRefresh) {
                        attemptedUnauthorizedRefresh = true;
                        void tryRefreshAfterUnauthorized(notificationsUrl).then((refreshed) => {
                            if (disposed || stream !== instance) return;
                            if (refreshed) {
                                startStream();
                            } else {
                                setConnection("signed-out");
                            }
                        });
                        return;
                    }
                    setConnection("signed-out");
                    return;
                }
                setConnection("disconnected");
            },
            onDown: (error) => {
                if (disposed || stream !== instance) return;
                const status = Reflect.get(Object(error), "status");
                if (connection === "signed-out" || status === 401 || status === 403) {
                    setConnection("signed-out");
                } else {
                    setConnection("disconnected");
                }
            },
        });
        stream = instance;
    };

    const offStorage = onOidcGrantStorageChange(() => {
        if (disposed) return;
        attemptedUnauthorizedRefresh = false;
        startStream();
    });

    const offPageHide = typeof window !== "undefined" && typeof window.addEventListener === "function"
        ? on.target(window, "pagehide", () => {
            if (disposed) return;
            stream?.close();
            stream = null;
            setConnection("disconnected");
        })
        : () => {};

    const offPageShow = typeof window !== "undefined" && typeof window.addEventListener === "function"
        ? on.target(window, "pageshow", (event) => {
            if (disposed) return;
            if (/** @type {{ persisted?: boolean }} */ (event).persisted) {
                startStream();
            }
        })
        : () => {};

    onConnectionChange?.(connection);
    startStream();

    return {
        get state() {
            return watchState;
        },
        get connection() {
            return connection;
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            offStorage();
            offPageHide();
            offPageShow();
            stream?.close();
            stream = null;
        },
    };
}
