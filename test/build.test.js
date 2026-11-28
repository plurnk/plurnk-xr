import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { test } from "node:test";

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
