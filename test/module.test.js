import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { brotliDecompressSync } from "node:zlib";
import { test } from "node:test";
import createModule from "../src/module.js";
import { negotiateEncoding } from "../src/static-assets.js";

const PACKAGE_VERSION = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
).version;

/**
 * Mount `createModule()` alongside a simulated `/` root handler using `HttpListener`'s
 * longest-prefix dispatch contract.
 * @param {ReturnType<typeof createModule>} xrModule
 * @param {{ readonly face: () => unknown }} [credentials]
 */
async function startMountedServer(xrModule, credentials) {
    /** @type {Map<string, (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void> | void>} */
    const routes = new Map([
        ["/", (_req, res) => {
            res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
            res.end("web-root");
        }],
    ]);

    xrModule.setup?.({});
    await xrModule.start?.({
        credentials: credentials ?? null,
        registerHttpRoute(prefix, handler) {
            routes.set(prefix, handler);
        },
    });

    const ordered = [...routes.entries()].toSorted(([a], [b]) => b.length - a.length);
    const server = createServer(async (req, res) => {
        const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
        const match = ordered.find(([prefix]) =>
            prefix === "/" || pathname === prefix || pathname.startsWith(`${prefix}/`));
        assert.ok(match, "root fallback exists");
        await match[1](req, res);
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    return {
        origin: `http://127.0.0.1:${addr.port}`,
        async close() {
            await xrModule.close?.();
            await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve(undefined))));
        },
    };
}

/**
 * Save and restore process.env keys around a callback.
 * @template T
 * @param {Record<string, string | undefined>} overrides
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
async function withEnv(overrides, fn) {
    /** @type {Map<string, string | undefined>} */
    const prior = new Map();
    for (const [key, value] of Object.entries(overrides)) {
        prior.set(key, process.env[key]);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    try {
        return await fn();
    } finally {
        for (const [key, value] of prior) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

test("{§xr-host} {§xr-assets} {§xr-launch-shell} {§xr-browser-security} /xr redirects to /xr/, coexists with /, and serves the OTM launch shell", async () => {
    const xrModule = createModule();
    assert.deepEqual(xrModule.mounts, ["/xr"]);
    assert.deepEqual(xrModule.surfaces, [{ id: "xr", path: "/xr/", label: "Plurnk XR", glyph: "🥽" }]);
    assert.deepEqual(xrModule.contained, []);

    const host = await startMountedServer(xrModule);
    try {
        // Root `/` and sibling `/xrx` stay owned by `/`
        const rootRes = await fetch(`${host.origin}/`);
        assert.equal(rootRes.status, 200);
        assert.equal(await rootRes.text(), "web-root");

        const siblingRes = await fetch(`${host.origin}/xrx`);
        assert.equal(siblingRes.status, 200);
        assert.equal(await siblingRes.text(), "web-root");

        // Bare `/xr` redirects 303 to `/xr/` preserving query parameters
        const bareRes = await fetch(`${host.origin}/xr?probe=1`, { redirect: "manual" });
        assert.equal(bareRes.status, 303);
        assert.equal(bareRes.headers.get("location"), "/xr/?probe=1");
        assert.equal(bareRes.headers.get("permissions-policy"), "xr-spatial-tracking=(self)");

        for (const path of ["/xr/", "/xr/index.html", "/xr/?probe=1"]) {
            const res = await fetch(`${host.origin}${path}`);
            assert.equal(res.status, 200, path);
            assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
            assert.equal(res.headers.get("cache-control"), "no-store");
            assert.equal(res.headers.get("x-frame-options"), "DENY");
            assert.equal(res.headers.get("x-content-type-options"), "nosniff");
            assert.equal(res.headers.get("referrer-policy"), "no-referrer");
            assert.equal(res.headers.get("permissions-policy"), "xr-spatial-tracking=(self)");
            const csp = res.headers.get("content-security-policy") ?? "";
            assert.match(csp, /default-src 'self'/u);
            assert.match(csp, /script-src 'self'/u);
            assert.match(csp, /connect-src 'self'(?:;|$)/u);

            const html = await res.text();
            assert.match(html, /data-app-name="Plurnk XR"/u);
            assert.match(html, /data-notifications-url="\/notifications"/u);
            assert.match(html, /data-callout-ms="8000"/u);
            assert.ok(html.includes(`data-xr-version="${PACKAGE_VERSION}"`));
            assert.match(html, /<body[^>]*\bdata-gain="35"/u);
            assert.match(html, /<body[^>]*\bdata-visibility="on"/u);
            assert.match(html, /id="xr-mascot"/u);
            assert.match(html, /data-xr-mode="immersive-vr"/u);
            assert.match(html, /data-xr-mode="immersive-ar"/u);
            assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/iu);
            assert.doesNotMatch(html, /\bstyle=/iu);
        }

        const mascotRes = await fetch(`${host.origin}/xr/icons/plurnk-3d.svg`);
        assert.equal(mascotRes.status, 200);
        assert.equal(mascotRes.headers.get("content-type"), "image/svg+xml");
        const mascotSvg = await mascotRes.text();
        assert.match(mascotSvg, /#FF2638/iu);
        assert.match(mascotSvg, /#00C8FF/iu);
        assert.doesNotMatch(mascotSvg, /\bstyle=/iu);

        const notoNoticeRes = await fetch(`${host.origin}/xr/icons/NOTO-NOTICE.txt`);
        assert.equal(notoNoticeRes.status, 200);
        assert.match(await notoNoticeRes.text(), /Apache License, Version 2\.0/u);

        const apacheRes = await fetch(`${host.origin}/xr/icons/APACHE-2.0.txt`);
        assert.equal(apacheRes.status, 200);
        assert.match(await apacheRes.text(), /Apache License/u);

        const licenseRes = await fetch(`${host.origin}/xr/vendor/OTM-LICENSE.txt`);
        assert.equal(licenseRes.status, 200);
        assert.match(await licenseRes.text(), /MIT License/iu);

        const headRes = await fetch(`${host.origin}/xr/`, { method: "HEAD" });
        assert.equal(headRes.status, 200);
        assert.ok(Number(headRes.headers.get("content-length")) > 0);
        assert.equal(await headRes.text(), "");

        const postRes = await fetch(`${host.origin}/xr/`, { method: "POST" });
        assert.equal(postRes.status, 405);
        assert.equal(postRes.headers.get("allow"), "GET, HEAD");

        const missingRes = await fetch(`${host.origin}/xr/does-not-exist`);
        assert.equal(missingRes.status, 404);
        assert.match(await missingRes.text(), /data-xr-error/u);
    } finally {
        await host.close();
    }
});

test("{§xr-assets} {§xr-asset-encoding} static assets negotiate br, gzip, identity, and 406 exclusions without exposing sidecar URLs", async () => {
    const inventory = JSON.parse(await readFile(new URL("../dist/assets.json", import.meta.url), "utf8"));
    const jsEntry = inventory.find(([, , mediaType]) => mediaType === "text/javascript");
    assert.ok(jsEntry, "compiled JS entry exists");
    const [jsPath, jsFile, , encodedMap] = jsEntry;
    const identityBytes = await readFile(new URL(`../dist/${jsFile}`, import.meta.url));

    const host = await startMountedServer(createModule());
    try {
        const identityRes = await fetch(`${host.origin}${jsPath}`, {
            headers: { "accept-encoding": "" },
        });
        assert.equal(identityRes.status, 200);
        assert.equal(identityRes.headers.get("content-encoding"), null);
        assert.match(identityRes.headers.get("vary") ?? "", /Accept-Encoding/u);
        assert.deepEqual(Buffer.from(await identityRes.arrayBuffer()), identityBytes);

        if (encodedMap.br) {
            const brRes = await fetch(`${host.origin}${jsPath}`, {
                headers: { "accept-encoding": "br, gzip" },
            });
            assert.equal(brRes.status, 200);
            const rawBuf = Buffer.from(await brRes.arrayBuffer());
            const decoded = rawBuf.equals(identityBytes) ? rawBuf : brotliDecompressSync(rawBuf);
            assert.deepEqual(decoded, identityBytes);

            const sidecarRes = await fetch(`${host.origin}/xr/${encodedMap.br}`);
            assert.equal(sidecarRes.status, 404, "sidecars are never directly addressable");
        }

        const rejectAllRes = await fetch(`${host.origin}${jsPath}`, {
            headers: { "accept-encoding": "*;q=0" },
        });
        assert.equal(rejectAllRes.status, 406);
    } finally {
        await host.close();
    }

    assert.equal(negotiateEncoding(undefined, ["br", "gzip", "identity"]), "identity");
    assert.equal(negotiateEncoding("br, gzip", ["br", "gzip", "identity"]), "br");
    assert.equal(negotiateEncoding("gzip;q=0.9, br;q=0.5", ["br", "gzip", "identity"]), "gzip");
    assert.equal(negotiateEncoding("x-gzip", ["gzip", "identity"]), "gzip");
    assert.equal(negotiateEncoding("br;q=0, gzip;q=0", ["br", "gzip", "identity"]), "identity");
    assert.equal(negotiateEncoding("identity;q=0, br;q=0", ["br", "identity"]), undefined);
    assert.equal(negotiateEncoding("*;q=0", ["br", "gzip", "identity"]), undefined);
});

test("{§xr-configuration} {§xr-browser-security} custom knobs, external ACP/issuer origins, containment, and missing floor behavior", async () => {
    await withEnv({
        PLURNK_XR_APP_NAME: "Focus <XR>",
        PLURNK_XR_INITIAL_GAIN: "72",
        PLURNK_XR_INITIAL_VISIBILITY: "passive",
        PLURNK_XR_CALLOUT_MS: "12000",
        PLURNK_ACP_URL: "https://acp.example:8443/acp",
    }, async () => {
        const xrModule = createModule();
        assert.deepEqual(xrModule.contained, []);
        const host = await startMountedServer(xrModule, {
            face: () => ({ authorizationServer: "https://auth.example" }),
        });
        try {
            const res = await fetch(`${host.origin}/xr/`);
            assert.equal(res.status, 200);
            const csp = res.headers.get("content-security-policy") ?? "";
            assert.match(csp, /connect-src 'self' https:\/\/acp\.example:8443 https:\/\/auth\.example/u);
            const html = await res.text();
            assert.match(html, /<title>Focus &lt;XR&gt;<\/title>/u);
            assert.match(html, /data-app-name="Focus &lt;XR&gt;"/u);
            assert.match(html, /data-notifications-url="https:\/\/acp\.example:8443\/notifications"/u);
            assert.match(html, /data-callout-ms="12000"/u);
            assert.match(html, /<body[^>]*\bdata-gain="72"/u);
            assert.match(html, /<body[^>]*\bdata-visibility="passive"/u);

            const sameHostRes = await fetch(`${host.origin}/xr/`, {
                headers: { "x-forwarded-host": "auth.example" },
            });
            const sameHostCsp = sameHostRes.headers.get("content-security-policy") ?? "";
            assert.doesNotMatch(sameHostCsp, /https:\/\/auth\.example/u);
        } finally {
            await host.close();
        }
    });

    await withEnv({
        PLURNK_XR_APP_NAME: "   ",
        PLURNK_XR_INITIAL_GAIN: "150",
        PLURNK_XR_INITIAL_VISIBILITY: "strobe",
        PLURNK_XR_CALLOUT_MS: "500",
        PLURNK_ACP_URL: "ftp://invalid.example/acp",
    }, async () => {
        const xrModule = createModule();
        assert.deepEqual(xrModule.surfaces, []);
        assert.deepEqual(
            xrModule.contained?.map((entry) => entry.key),
            [
                "PLURNK_XR_APP_NAME",
                "PLURNK_XR_INITIAL_GAIN",
                "PLURNK_XR_INITIAL_VISIBILITY",
                "PLURNK_XR_CALLOUT_MS",
                "PLURNK_ACP_URL",
            ],
        );
        const host = await startMountedServer(xrModule);
        try {
            const res = await fetch(`${host.origin}/xr/`);
            assert.equal(res.status, 503);
            assert.match(await res.text(), /configuration is invalid/u);
        } finally {
            await host.close();
        }
    });

    await withEnv({ PLURNK_XR_INITIAL_GAIN: undefined }, () => {
        assert.throws(() => createModule(), /PLURNK_XR_INITIAL_GAIN/u);
    });
});
