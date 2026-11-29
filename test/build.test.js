import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { test } from "node:test";

const execFileAsync = promisify(execFile);

test("{§xr-assets} {§xr-asset-encoding} dist/assets.json inventories /xr/* resources and valid smaller sidecars only", async () => {
    /** @type {Array<[string, string, string, Record<string, string>]>} */
    const inventory = JSON.parse(await readFile(new URL("../dist/assets.json", import.meta.url), "utf8"));
    assert.ok(inventory.length >= 3, "includes HTML, CSS, and JS assets");

    const paths = inventory.map(([pathname]) => pathname);
    assert.deepEqual(paths, [...paths].toSorted((a, b) => a.localeCompare(b)), "inventory is deterministically sorted");
    for (const pathname of paths) {
        assert.ok(pathname.startsWith("/xr/"), `asset pathname '${pathname}' stays under /xr/`);
        assert.ok(!pathname.endsWith(".br") && !pathname.endsWith(".gz"), "sidecars are omitted from public URLs");
    }

    const htmlEntry = inventory.find(([pathname]) => pathname === "/xr/index.html");
    assert.ok(htmlEntry, "/xr/index.html is present");
    assert.deepEqual(htmlEntry[3], {}, "HTML documents are not pre-compressed");

    for (const [, file, , encoded] of inventory) {
        const original = await readFile(new URL(`../dist/${file}`, import.meta.url));
        for (const [codec, sidecar] of Object.entries(encoded)) {
            const compressed = await readFile(new URL(`../dist/${sidecar}`, import.meta.url));
            assert.ok(
                compressed.byteLength < original.byteLength,
                `${sidecar} (${compressed.byteLength}B) must be smaller than ${file} (${original.byteLength}B)`,
            );
            const roundTrip = codec === "br" ? brotliDecompressSync(compressed) : gunzipSync(compressed);
            assert.deepEqual(roundTrip, original, `${sidecar} decompresses identically`);
        }
    }
});

test("{§xr-assets} {§xr-host} scripts/dev-loader.mjs resolves @plurnk/plurnk-xr/module and compiles live assets cleanly", async () => {
    const loaderPath = new URL("../scripts/dev-loader.mjs", import.meta.url).pathname;
    const inlineCheck = [
        "const mod = await import('@plurnk/plurnk-xr/module');",
        "const instance = mod.default();",
        "let handler = null;",
        "await instance.start({ registerHttpRoute(_p, h) { handler = h; }, credentials: null });",
        "if (typeof handler !== 'function') throw new Error('missing route handler');",
        "await instance.close();",
        "console.log(JSON.stringify({ mounts: instance.mounts, surfaces: instance.surfaces }));",
    ].join(" ");

    const { stdout } = await execFileAsync(process.execPath, [
        "--import",
        loaderPath,
        "--input-type=module",
        "-e",
        inlineCheck,
    ]);
    const parsed = JSON.parse(stdout.trim());
    assert.deepEqual(parsed.mounts, ["/xr"]);
    assert.equal(parsed.surfaces[0]?.id, "xr");
    assert.equal(parsed.surfaces[0]?.path, "/xr/");
});
