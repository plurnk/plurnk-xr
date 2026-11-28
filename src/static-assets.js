import { open, readFile } from "node:fs/promises";
import { RequestError } from "./http.js";

/** @typedef {[string, string, string, Record<string, string>]} AssetEntry */
/** @typedef {{ readonly byteLength: number, readonly file: URL } | { readonly byteLength: number, readonly body: Buffer }} AssetRepresentation */
/** @typedef {{ readonly mediaType: string, readonly representations: ReadonlyMap<string, AssetRepresentation>, readonly preferred: readonly string[] }} LoadedAsset */

const QVALUE_PATTERN = /^(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?)$/u;

/**
 * {§xr-asset-encoding} Parse and negotiate RFC 9110 §12.5.3 `Accept-Encoding` against
 * `preferred` (ordered smallest representation first) with zero third-party runtime dependencies.
 * @param {string | readonly string[] | undefined} rawHeader
 * @param {readonly string[]} preferred
 * @returns {string | undefined}
 */
export function negotiateEncoding(rawHeader, preferred) {
    const joined = typeof rawHeader === "string"
        ? rawHeader
        : rawHeader !== undefined
            ? rawHeader.join(", ")
            : "";
    if (joined.trim() === "") {
        return preferred.includes("identity") ? "identity" : preferred[0];
    }

    /** @type {Map<string, number>} */
    const explicit = new Map();
    /** @type {number | null} */
    let wildcard = null;

    for (const part of joined.split(",")) {
        const trimmed = part.trim();
        if (trimmed === "") continue;
        const segments = trimmed.split(";").map((s) => s.trim());
        const rawCoding = segments[0]?.toLowerCase() ?? "";
        if (rawCoding === "") continue;
        const coding = rawCoding === "x-gzip" ? "gzip" : rawCoding;
        let q = 1;
        let valid = true;
        for (let i = 1; i < segments.length; i += 1) {
            const param = segments[i];
            if (param === "") continue;
            const eq = param.indexOf("=");
            if (eq < 0) {
                valid = false;
                break;
            }
            const name = param.slice(0, eq).trim().toLowerCase();
            const value = param.slice(eq + 1).trim();
            if (name === "q") {
                if (!QVALUE_PATTERN.test(value)) {
                    valid = false;
                    break;
                }
                q = Number(value);
            }
        }
        if (!valid) continue;
        if (coding === "*") {
            wildcard = wildcard === null ? q : Math.max(wildcard, q);
        } else {
            const prev = explicit.get(coding);
            explicit.set(coding, prev === undefined ? q : Math.max(prev, q));
        }
    }

    /** @type {string | undefined} */
    let bestCoding;
    let bestWeight = 0;

    for (const candidate of preferred) {
        const key = candidate.toLowerCase();
        /** @type {number} */
        let weight;
        const direct = explicit.get(key);
        if (direct !== undefined) {
            weight = direct;
        } else if (wildcard !== null) {
            weight = wildcard;
        } else if (key === "identity") {
            // RFC 9110 §12.5.3: identity remains acceptable at lowest positive weight unless excluded.
            weight = 0.0001;
        } else {
            weight = 0;
        }
        if (weight > bestWeight) {
            bestWeight = weight;
            bestCoding = candidate;
        }
    }

    return bestCoding;
}

/**
 * Verify a packaged `dist/` representation is a regular file at startup without pinning bytes in heap memory.
 * @param {URL} url
 * @returns {Promise<{ readonly byteLength: number, readonly file: URL }>}
 */
async function verifyFileRepresentation(url) {
    const handle = await open(url, "r");
    try {
        const info = await handle.stat();
        if (!info.isFile()) {
            throw new Error(`Declared XR asset '${url.pathname}' is not a regular file.`);
        }
        return { byteLength: info.size, file: url };
    } finally {
        await handle.close();
    }
}

/**
 * {§xr-asset-encoding} Verify all declared representations before admitting requests.
 * @param {string} file
 * @param {string} mediaType
 * @param {Record<string, string>} encoded
 * @returns {Promise<LoadedAsset>}
 */
export async function readAsset(file, mediaType, encoded) {
    const identity = await verifyFileRepresentation(new URL(`../dist/${file}`, import.meta.url));
    const variants = await Promise.all(Object.entries(encoded).map(async ([encoding, path]) =>
        /** @type {const} */ ([encoding, await verifyFileRepresentation(new URL(`../dist/${path}`, import.meta.url))])));
    /** @type {Map<string, AssetRepresentation>} */
    const representations = new Map([["identity", identity], ...variants]);
    const preferred = [...representations]
        .toSorted(([, a], [, b]) => a.byteLength - b.byteLength)
        .map(([encoding]) => encoding);
    return { mediaType, representations, preferred };
}

/**
 * Read a representation's bytes on demand.
 * @param {LoadedAsset} asset
 * @param {string} [encoding]
 * @returns {Promise<Buffer>}
 */
export async function readAssetBytes(asset, encoding = "identity") {
    const representation = asset.representations.get(encoding);
    if (representation === undefined) {
        throw new Error(`Undeclared XR asset representation '${encoding}'.`);
    }
    return "body" in representation ? representation.body : await readFile(representation.file);
}

/**
 * {§xr-asset-encoding} Serve negotiated static representations with `Vary: Accept-Encoding` and `nosniff`.
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {LoadedAsset} asset
 */
export async function sendAsset(req, res, asset) {
    res.appendHeader("vary", "Accept-Encoding");
    const encoding = negotiateEncoding(req.headers["accept-encoding"], asset.preferred);
    if (encoding === undefined) throw new RequestError(406, "No acceptable content encoding.");
    const representation = asset.representations.get(encoding);
    if (representation === undefined) throw new Error("Negotiated an undeclared XR asset representation.");
    const body = req.method === "HEAD"
        ? undefined
        : "body" in representation
            ? representation.body
            : await readFile(representation.file);
    res.writeHead(200, {
        "content-type": asset.mediaType.startsWith("text/") ? `${asset.mediaType}; charset=utf-8` : asset.mediaType,
        "content-length": body?.byteLength ?? representation.byteLength,
        "x-content-type-options": "nosniff",
        ...(encoding === "identity" ? {} : { "content-encoding": encoding }),
    });
    res.end(body);
}
