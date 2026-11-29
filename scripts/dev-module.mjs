import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv, promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";
import createModule from "../src/module.js";
import { readAssetBytes } from "../src/static-assets.js";

const execFileAsync = promisify(execFile);
const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);
const CODECS = /** @type {const} */ ([["br", compressBrotli], ["gzip", compressGzip]]);
const otmBuildBin = fileURLToPath(new URL("../node_modules/on_the_money/src/build/main.js", import.meta.url));

/** @type {Record<string, string | undefined>} */
const MEDIA_TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".txt": "text/plain",
};

/**
 * @param {Buffer} body
 * @param {string} mediaType
 * @returns {Promise<import("../src/static-assets.js").LoadedAsset>}
 */
async function encodeAsset(body, mediaType) {
    /** @type {Array<readonly [string, import("../src/static-assets.js").AssetRepresentation]>} */
    const variants = mediaType === "text/html"
        ? []
        : (await Promise.all(CODECS.map(async ([encoding, compress]) => {
            const bytes = /** @type {Buffer} */ (await compress(body));
            return bytes.byteLength < body.byteLength
                ? /** @type {const} */ ([encoding, { byteLength: bytes.byteLength, body: bytes }])
                : null;
        }))).filter((entry) => entry !== null);
    /** @type {Map<string, import("../src/static-assets.js").AssetRepresentation>} */
    const representations = new Map([["identity", { byteLength: body.byteLength, body }], ...variants]);
    const preferred = [...representations]
        .toSorted(([, a], [, b]) => a.byteLength - b.byteLength)
        .map(([encoding]) => encoding);
    return { mediaType, representations, preferred };
}

/** @param {string} directory */
async function treeSignature(directory) {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => resolve(entry.parentPath, entry.name))
        .toSorted();
    const parts = await Promise.all(files.map(async (file) => {
        const info = await stat(file);
        return `${relative(directory, file)}:${info.size}:${info.mtimeMs}`;
    }));
    return parts.join("\n");
}

/**
 * {§xr-assets} Live-source development module: compiles `xr/` + `src/documents.js` via `otm-build`
 * into a disposable directory whenever source mtime/size changes without restarting the daemon.
 */
export default function createDevModule() {
    const xrDir = fileURLToPath(new URL("../xr/", import.meta.url));
    const documentsPath = fileURLToPath(new URL("../src/documents.js", import.meta.url));
    const defaultsText = readFileSync(new URL("../.env.defaults", import.meta.url), "utf8");
    for (const [key, value] of Object.entries(parseEnv(defaultsText))) {
        if (value !== undefined) process.env[key] ??= value;
    }

    /** @type {string | null} */
    let outDir = null;
    /** @type {import("../src/module.js").DocumentKnobs | null} */
    let knobs = null;
    let currentSignature = "";
    let currentDocumentsMtime = -1;
    let generation = 0;
    /** @type {typeof import("../src/documents.js").default | null} */
    let DocumentsClass = null;
    /** @type {{ documents: import("../src/documents.js").default, resources: Map<string, import("../src/static-assets.js").LoadedAsset> } | null} */
    let compiled = null;
    /** @type {Promise<void> | null} */
    let building = null;

    async function sourceSignature() {
        const [xrSig, docStat] = await Promise.all([treeSignature(xrDir), stat(documentsPath)]);
        return { signature: `${xrSig}\n@documents:${docStat.size}:${docStat.mtimeMs}`, docMtime: docStat.mtimeMs };
    }

    async function ensureCurrent() {
        const { signature, docMtime } = await sourceSignature();
        if (compiled !== null && signature === currentSignature) return compiled;
        if (building !== null) {
            await building;
            if (compiled !== null && (await sourceSignature()).signature === currentSignature) return compiled;
        }
        building = (async () => {
            if (outDir === null) outDir = await mkdtemp(join(tmpdir(), "plurnk-xr-dev-"));
            else await rm(outDir, { recursive: true, force: true });
            await mkdir(outDir, { recursive: true });

            if (DocumentsClass === null || docMtime !== currentDocumentsMtime) {
                generation += 1;
                const mod = await import(`${pathToFileURL(documentsPath).href}?v=${generation}`);
                DocumentsClass = mod.default;
                currentDocumentsMtime = docMtime;
            }

            await execFileAsync(process.execPath, [otmBuildBin, xrDir, "--out", outDir]);
            const vendorDir = resolve(outDir, "vendor");
            await mkdir(vendorDir, { recursive: true });
            await copyFile(
                new URL("../node_modules/on_the_money/LICENSE", import.meta.url),
                resolve(vendorDir, "OTM-LICENSE.txt"),
            );

            const entries = (await readdir(outDir, { recursive: true, withFileTypes: true }))
                .filter((entry) => entry.isFile());
            const assetPairs = await Promise.all(entries.map(async (entry) => {
                const full = resolve(entry.parentPath, entry.name);
                const rel = relative(outDir, full).replaceAll("\\", "/");
                const mediaType = MEDIA_TYPES[extname(rel)];
                if (!mediaType) throw new Error(`Undeclared media type for built XR asset: ${rel}`);
                return /** @type {const} */ ([`/xr/${rel}`, await encodeAsset(await readFile(full), mediaType)]);
            }));

            const resources = new Map(assetPairs);
            const root = resources.get("/xr/index.html");
            if (root === undefined) throw new Error("The XR asset inventory must include /xr/index.html.");
            const rootHtml = (await readAssetBytes(root)).toString("utf8");
            const activeKnobs = knobs ?? {
                appName: "Plurnk XR",
                initialGain: 35,
                initialVisibility: "on",
                calloutMs: 8000,
                notificationsUrl: "/notifications",
            };
            const documents = new DocumentsClass(rootHtml, activeKnobs);
            compiled = { documents, resources };
            currentSignature = (await sourceSignature()).signature;
        })();
        try {
            await building;
        } finally {
            building = null;
        }
        if (compiled === null) throw new Error("XR development build produced no assets.");
        return compiled;
    }

    return createModule({
        async start(initialKnobs) {
            knobs = initialKnobs;
            compiled = null;
            await ensureCurrent();
        },
        async snapshot() {
            return await ensureCurrent();
        },
        async close() {
            if (outDir !== null) {
                const dir = outDir;
                outDir = null;
                await rm(dir, { recursive: true, force: true });
            }
        },
    });
}
