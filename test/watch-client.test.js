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
        await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
});
