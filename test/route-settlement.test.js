import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import Documents from "../src/documents.js";
import createModule from "../src/module.js";

const MINIMAL_HTML = [
    "<!doctype html>",
    "<html lang=\"en\">",
    "<head>",
    "  <title>Plurnk XR</title>",
    "  <link rel=\"stylesheet\" href=\"assets/styles.css\">",
    "</head>",
    "<body data-gain=\"35\"><h1 data-app-title>Plurnk XR</h1><input id=\"xr-gain\" type=\"range\" value=\"35\"><span data-text=\"gain\">35</span></body>",
    "</html>",
].join("\n");

test("{§xr-route-settlement} stop refuses new requests with 503 Problem JSON while close joins admitted handlers", async () => {
    /** @type {(() => void) | null} */
    let releaseSnapshot = null;
    const snapshotEntered = new Promise((resolve) => {
        releaseSnapshot = () => resolve(undefined);
    });
    /** @type {(() => void) | null} */
    let allowSnapshotFinish = null;
    const gate = new Promise((resolve) => {
        allowSnapshotFinish = () => resolve(undefined);
    });
    let closedAssets = false;
    let snapshotCalls = 0;

    const xrModule = createModule({
        async start() {},
        async snapshot() {
            snapshotCalls += 1;
            releaseSnapshot?.();
            await gate;
            return {
                documents: new Documents(MINIMAL_HTML, {
                    appName: "Plurnk XR",
                    initialGain: 35,
                    initialVisibility: "on",
                    calloutMs: 8000,
                    notificationsUrl: "/notifications",
                }),
                resources: new Map(),
            };
        },
        async close() {
            closedAssets = true;
        },
    });

    /** @type {((req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void> | void) | null} */
    let handler = null;
    await xrModule.start?.({
        registerHttpRoute(_prefix, fn) {
            handler = fn;
        },
    });
    assert.ok(handler);

    const server = createServer((req, res) => handler?.(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;

    try {
        const inFlight = fetch(`${origin}/xr/`);
        await snapshotEntered;

        xrModule.stop?.();

        const stoppedGet = await fetch(`${origin}/xr/`);
        assert.equal(stoppedGet.status, 503);
        assert.equal(stoppedGet.headers.get("content-type"), "application/problem+json");
        const problem = await stoppedGet.json();
        assert.equal(problem.status, 503);
        assert.match(problem.type, /service-stopping/u);
        assert.equal(snapshotCalls, 1);

        const stoppedHead = await fetch(`${origin}/xr/`, { method: "HEAD" });
        assert.equal(stoppedHead.status, 503);
        assert.equal(await stoppedHead.text(), "");

        let closeSettled = false;
        const closing = Promise.resolve(xrModule.close?.()).then(() => {
            closeSettled = true;
        });
        await Promise.resolve();
        assert.equal(closeSettled, false);

        allowSnapshotFinish?.();
        const admittedRes = await inFlight;
        assert.equal(admittedRes.status, 200);
        await closing;
        assert.equal(closeSettled, true);
        assert.equal(closedAssets, true);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
});

test("{§xr-route-settlement} close works without prior start and preserves asset cleanup failures", async () => {
    const idleModule = createModule({
        async start() {},
        async snapshot() {
            throw new Error("unused");
        },
    });
    await idleModule.close?.();

    const failingCleanupModule = createModule({
        async start() {},
        async snapshot() {
            throw new Error("unused");
        },
        async close() {
            throw new Error("asset-cleanup-boom");
        },
    });
    await assert.rejects(() => Promise.resolve(failingCleanupModule.close?.()), /asset-cleanup-boom/u);
});
