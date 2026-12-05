import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { setupDOM } from "on_the_money/test";
import {
    beginSignInHandoff,
    OIDC_GRANT_KEY,
    OIDC_PKCE_KEY,
    resolveWatchHeaders,
} from "../xr/auth.js";
import { connectWatchPlane } from "../xr/watch-client.js";

test("{§xr-watch-plane} connectWatchPlane streams snapshot + deltas, attaches/refreshes OIDC Bearer tokens, and fails closed on 401", async () => {
    /** @type {Array<{ auth: string | undefined, lastEventId: string | undefined }>} */
    const seenRequests = [];
    let mode = "stream";
    /** @type {(() => void) | null} */
    let resolveDelivered = null;
    const delivered = new Promise((resolve) => {
        resolveDelivered = () => resolve(undefined);
    });

    const server = createServer(async (req, res) => {
        if (req.url === "/oauth/token" && req.method === "POST") {
            let body = "";
            for await (const chunk of req) body += chunk;
            assert.match(body, /grant_type=refresh_token/u);
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({
                access_token: "fresh-bearer-token",
                expires_in: 3600,
            }));
            return;
        }

        if (req.url === "/notifications") {
            seenRequests.push({
                auth: req.headers.authorization,
                lastEventId: /** @type {string | undefined} */ (req.headers["last-event-id"]),
            });
            if (mode === "unauthorized") {
                res.writeHead(401, { "content-type": "application/problem+json" });
                res.end(JSON.stringify({ status: 401, title: "Unauthorized" }));
                return;
            }
            res.writeHead(200, {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-cache",
            });
            const snapshot = {
                id: 3,
                event: "notifications/snapshot",
                timestamp: 1000,
                workspaceId: null,
                sessionId: null,
                data: {
                    reason: "initial",
                    epoch: "ep1",
                    latestId: 3,
                    workspaces: [{ id: 1, name: "xr", projectRoot: "/xr", projectLabel: "xr" }],
                    sessions: [{
                        workspaceId: 1,
                        id: 5,
                        name: "session1",
                        parentSessionId: null,
                        parentName: null,
                        parentOrigin: null,
                        kind: "root",
                        lifecycle: "running",
                        gates: 0,
                        reply: null,
                    }],
                    proposals: [],
                    interactions: [],
                    omitted: 0,
                },
            };
            const proposal = {
                id: 4,
                event: "loop/proposal",
                timestamp: 1050,
                workspaceId: 1,
                sessionId: 5,
                data: {
                    logEntryId: 12,
                    sessionId: 5,
                    session: "session1",
                    loopId: 1,
                    turnId: 1,
                    coordinate: "1/1/1",
                    op: "sh",
                    target: { scheme: "sh", authority: null, pathname: null },
                    body: "",
                    attrs: {},
                    owner: "client",
                    disposition: { decision: "review" },
                    subject: { type: "command", command: "npm test", cwd: "/xr" },
                },
            };
            res.write(`id: ep1:3\nevent: notifications/snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
            res.write(`id: ep1:4\nevent: loop/proposal\ndata: ${JSON.stringify(proposal)}\n\n`);
            resolveDelivered?.();
            return;
        }

        res.writeHead(404);
        res.end();
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;

    const { window } = setupDOM("<div></div>", { url: `${origin}/xr/` });
    // Seed an expired OIDC grant with refresh_token so auth.js refreshes before connecting
    window.localStorage.setItem(OIDC_GRANT_KEY, JSON.stringify({
        acpOrigin: origin,
        clientId: "plurnk-web",
        tokenEndpoint: `${origin}/oauth/token`,
        accessToken: "expired-token",
        refreshToken: "refresh-123",
        expiresAt: Date.now() - 10_000,
    }));

    /** @type {string[]} */
    const states = [];
    /** @type {Array<import("../xr/engine/watch-store.js").WatchReduceOutcome>} */
    const updates = [];

    const client = connectWatchPlane({
        notificationsUrl: `${origin}/notifications`,
        onConnectionChange: (s) => states.push(s),
        onUpdate: (u) => updates.push(u),
    });

    try {
        await delivered;
        // Wait one macrotask turn for ReadableStream line processing
        await new Promise((resolve) => setTimeout(resolve, 30));

        assert.equal(seenRequests[0]?.auth, "Bearer fresh-bearer-token");
        assert.ok(states.includes("connected"));
        assert.equal(updates.length, 2);
        assert.deepEqual(updates[0].cues, [], "snapshot produces zero cues");
        assert.equal(updates[1].cues[0]?.kind, "gate-opened");
        assert.equal(client.state.gates.get("proposal:1:12")?.summary, "sh: npm test");
    } finally {
        client.dispose();
    }

    // Verify unrecoverable 401 without refresh token transitions cleanly to signed-out
    window.localStorage.removeItem(OIDC_GRANT_KEY);
    mode = "unauthorized";
    /** @type {string[]} */
    const unauthStates = [];
    const unauthClient = connectWatchPlane({
        notificationsUrl: `${origin}/notifications`,
        onConnectionChange: (s) => unauthStates.push(s),
    });
    try {
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.equal(unauthClient.connection, "signed-out");
        assert.ok(unauthStates.includes("signed-out"));
    } finally {
        unauthClient.dispose();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
});

test("{§xr-watch-plane} Web Locks refresh adopts sibling-tab rotated grants and beginSignInHandoff discovers PKCE returnTo /xr/", async () => {
    let tokenPostCount = 0;
    const server = createServer((req, res) => {
        if (req.url === "/oauth/token" && req.method === "POST") {
            tokenPostCount += 1;
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ access_token: "opaque-token", id_token: "a.b.c", expires_in: 600 }));
            return;
        }
        if (req.url === "/.well-known/oauth-protected-resource") {
            const host = req.headers.host ?? "127.0.0.1";
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({
                resource: `http://${host}`,
                authorization_servers: [`http://${host}/issuer`],
                client_id: "plurnk-web",
            }));
            return;
        }
        if (req.url === "/.well-known/oauth-authorization-server/issuer") {
            const host = req.headers.host ?? "127.0.0.1";
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({
                issuer: `http://${host}/issuer`,
                authorization_endpoint: `http://${host}/issuer/authorize`,
                token_endpoint: `http://${host}/oauth/token`,
                code_challenge_methods_supported: ["S256"],
            }));
            return;
        }
        res.writeHead(404);
        res.end();
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;

    try {
        const { window } = setupDOM("<div></div>", { url: `${origin}/xr/` });
        // Simulate another tab (`plurnk-web`) rotating the grant while `/xr/` waits on navigator.locks
        window.localStorage.setItem(OIDC_GRANT_KEY, JSON.stringify({
            acpOrigin: origin,
            clientId: "plurnk-web",
            tokenEndpoint: `${origin}/oauth/token`,
            accessToken: "stale-jwt",
            refreshToken: "stale-refresh",
            expiresAt: Date.now() - 5_000,
        }));
        Object.defineProperty(globalThis.navigator, "locks", {
            configurable: true,
            value: {
                /** @template T @param {string} name @param {() => Promise<T>} fn */
                async request(name, fn) {
                    assert.equal(name, `plurnk:oauth:refresh:${origin}`);
                    window.localStorage.setItem(OIDC_GRANT_KEY, JSON.stringify({
                        acpOrigin: origin,
                        clientId: "plurnk-web",
                        tokenEndpoint: `${origin}/oauth/token`,
                        accessToken: "rotated-by-web-tab",
                        refreshToken: "rotated-refresh",
                        expiresAt: Date.now() + 60_000,
                    }));
                    return await fn();
                },
            },
        });

        const headers = await resolveWatchHeaders(`${origin}/notifications`);
        assert.equal(headers.Authorization, "Bearer rotated-by-web-tab");
        assert.equal(tokenPostCount, 0, "adopts sibling tab's rotated grant inside Web Lock without re-posting");

        // Verify PKCE S256 sign-in discovery sets returnTo="/xr/" and navigates to /issuer/authorize
        /** @type {string[]} */
        const navigations = [];
        const targetUrl = await beginSignInHandoff(`${origin}/notifications`, {
            returnTo: "/xr/",
            navigate: (url) => navigations.push(url),
        });
        assert.match(targetUrl, /\/issuer\/authorize\?/u);
        assert.match(targetUrl, /code_challenge_method=S256/u);
        assert.equal(navigations.length, 1);

        const savedPkce = JSON.parse(window.sessionStorage.getItem(OIDC_PKCE_KEY) ?? "null");
        assert.equal(savedPkce?.returnTo, "/xr/");
        assert.equal(savedPkce?.redirectUri, `${origin}/auth/callback`);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
});

test("{§xr-watch-plane} OIDC refresh bounds hung Web Locks and token endpoints, isolates caller aborts, and falls back on hung discovery", async () => {
    const origin = "http://127.0.0.1:49152";
    const { window } = setupDOM("<div></div>", { url: `${origin}/xr/` });
    window.localStorage.setItem(OIDC_GRANT_KEY, JSON.stringify({
        acpOrigin: origin,
        clientId: "plurnk-web",
        tokenEndpoint: `${origin}/oauth/token`,
        accessToken: "expired-jwt",
        refreshToken: "refresh-hung",
        expiresAt: Date.now() - 5_000,
    }));

    // 1. Hung Web Lock releases deterministically at timeoutMs without hanging resolveWatchHeaders.
    /** @type {AbortSignal | undefined} */
    let observedLockSignal;
    Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
            request(_name, options, _fn) {
                observedLockSignal = options?.signal;
                return new Promise(() => {});
            },
        },
    });
    const hungLockHeaders = await resolveWatchHeaders(`${origin}/notifications`, undefined, {
        timeoutMs: 40,
        fetchImpl: () => new Promise(() => {}),
    });
    assert.deepEqual(hungLockHeaders, {});
    assert.equal(observedLockSignal?.aborted, true, "3-arg Web Lock request receives aborted deadline signal");

    // 2. Caller 1 aborting its own signal never cancels the shared single-flight refresh for Caller 2.
    Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
            async request(_name, fn) {
                return await fn();
            },
        },
    });
    window.localStorage.setItem(OIDC_GRANT_KEY, JSON.stringify({
        acpOrigin: origin,
        clientId: "plurnk-web",
        tokenEndpoint: `${origin}/oauth/token`,
        accessToken: "expired-jwt-2",
        refreshToken: "refresh-shared",
        expiresAt: Date.now() - 5_000,
    }));
    const caller1Abort = new AbortController();
    const slowFetch = /** @type {typeof globalThis.fetch} */ (async () => {
        await new Promise((resolve) => setTimeout(resolve, 35));
        return new Response(JSON.stringify({
            access_token: "shared-fresh-token",
            expires_in: 600,
        }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const p1 = resolveWatchHeaders(`${origin}/notifications`, caller1Abort.signal, {
        fetchImpl: slowFetch,
        timeoutMs: 1_000,
    });
    const p2 = resolveWatchHeaders(`${origin}/notifications`, undefined, {
        fetchImpl: slowFetch,
        timeoutMs: 1_000,
    });
    caller1Abort.abort(new Error("caller 1 cancelled"));
    await assert.rejects(p1, /caller 1 cancelled/u);
    const h2 = await p2;
    assert.equal(h2.Authorization, "Bearer shared-fresh-token");

    // 3. Hung .well-known discovery falls back to `/` at timeoutMs.
    /** @type {string[]} */
    const navigations = [];
    const fallback = await beginSignInHandoff(`${origin}/notifications`, {
        timeoutMs: 40,
        fetchImpl: () => new Promise(() => {}),
        navigate: (url) => navigations.push(url),
    });
    assert.equal(fallback, "/");
    assert.deepEqual(navigations, ["/"]);
});

test("{§xr-watch-plane} connectWatchPlane disconnects on pagehide or service/hibernating and restores on BFCache pageshow", async () => {
    let connections = 0;
    /** @type {import("node:http").ServerResponse | null} */
    let latestSseRes = null;
    /** @type {(() => void) | null} */
    let onStreamOpened = null;

    const server = createServer((req, res) => {
        if (req.url === "/notifications") {
            connections += 1;
            latestSseRes = res;
            res.writeHead(200, {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-cache",
            });
            const snapshot = {
                id: connections,
                event: "notifications/snapshot",
                timestamp: 1000,
                workspaceId: null,
                sessionId: null,
                data: {
                    reason: "initial",
                    epoch: "ep-bf",
                    latestId: connections,
                    workspaces: [],
                    sessions: [],
                    proposals: [],
                    interactions: [],
                    omitted: 0,
                },
            };
            res.write(`id: ep-bf:${connections}\nevent: notifications/snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
            onStreamOpened?.();
            return;
        }
        res.writeHead(404);
        res.end();
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;
    const { window, Event: DomEvent } = /** @type {{ window: Window, Event: typeof Event }} */ (
        /** @type {unknown} */ (setupDOM("<div></div>", { url: `${origin}/xr/` }))
    );

    const waitOpen = () => new Promise((resolve) => {
        onStreamOpened = () => resolve(undefined);
    });
    const firstOpen = waitOpen();
    const client = connectWatchPlane({
        notificationsUrl: `${origin}/notifications`,
    });

    try {
        await firstOpen;
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(client.connection, "connected");
        assert.equal(connections, 1);

        // BFCache suspend + persisted restore
        window.dispatchEvent(new DomEvent("pagehide"));
        assert.equal(client.connection, "disconnected");

        const secondOpen = waitOpen();
        const showEvt = new DomEvent("pageshow");
        Object.defineProperty(showEvt, "persisted", { value: true });
        window.dispatchEvent(showEvt);
        await secondOpen;
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(client.connection, "connected");
        assert.equal(connections, 2);

        // Daemon hibernation frame cleanly closes stream to disconnected
        const hibernating = {
            id: 99,
            event: "service/hibernating",
            timestamp: 2000,
            workspaceId: null,
            sessionId: null,
            data: { reason: "idle" },
        };
        latestSseRes?.write(`id: ep-bf:99\nevent: service/hibernating\ndata: ${JSON.stringify(hibernating)}\n\n`);
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(client.connection, "disconnected");
    } finally {
        client.dispose();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
});
