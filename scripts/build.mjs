import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";

const execFileAsync = promisify(execFile);

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const xrSrcDir = resolve(rootDir, "xr");
const output = resolve(rootDir, "dist");
const otmBuildBin = fileURLToPath(new URL("../node_modules/on_the_money/src/build/main.js", import.meta.url));

// Pipe otm-build stdout to stderr so `npm pack --json` stdout stays pure JSON during prepack.
const { stdout, stderr } = await execFileAsync(process.execPath, [otmBuildBin, xrSrcDir, "--out", output]);
if (stdout.trim() !== "") console.error(stdout.trimEnd());
if (stderr.trim() !== "") console.error(stderr.trimEnd());

// Ship MIT attribution for bundled `on_the_money` runtime code.
const vendorDir = resolve(output, "vendor");
await mkdir(vendorDir, { recursive: true });
await copyFile(
    new URL("../node_modules/on_the_money/LICENSE", import.meta.url),
    resolve(vendorDir, "OTM-LICENSE.txt"),
);

// {§xr-assets} An inventory makes every emitted asset under /xr required at startup.
/** @type {Record<string, string | undefined>} */
const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".txt": "text/plain",
};

const files = (await readdir(output, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => {
        const file = relative(output, resolve(entry.parentPath, entry.name)).replaceAll("\\", "/");
        const type = types[extname(file)];
        if (!type) throw new Error(`Undeclared media type for built XR asset: ${file}`);
        return /** @type {const} */ ([`/xr/${file}`, file, type]);
    })
    .toSorted(([a], [b]) => a.localeCompare(b));

// {§xr-asset-encoding} Pre-compressed sidecars belong to their resource, never the public URL inventory.
const codecs = /** @type {const} */ ([
    ["br", ".br", promisify(brotliCompress)],
    ["gzip", ".gz", promisify(gzip)],
]);

const inventory = await Promise.all(files.map(async ([pathname, file, mediaType]) => {
    const body = await readFile(resolve(output, file));
    const encoded = mediaType === "text/html"
        ? []
        : await Promise.all(codecs.map(async ([encoding, suffix, compress]) => {
            const bytes = await compress(body);
            if (bytes.byteLength >= body.byteLength) return null;
            const target = `${file}${suffix}`;
            await writeFile(resolve(output, target), bytes);
            return /** @type {const} */ ([encoding, target]);
        }));
    return [pathname, file, mediaType, Object.fromEntries(encoded.filter((entry) => entry !== null))];
}));

await writeFile(resolve(output, "assets.json"), `${JSON.stringify(inventory, null, 2)}\n`);
console.error(`Built ${inventory.length} production XR assets in dist/.`);
