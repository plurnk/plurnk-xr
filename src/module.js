import { readFile } from "node:fs/promises";
import { Problems } from "@plurnk/plurnk-contracts";
import { ConfigurationError } from "@plurnk/plurnk-meta";
import Documents from "./documents.js";
import {
    parseNotificationsEndpoint,
    privateHeaders,
    privateHeadersFor,
    readAppName,
    readCalloutMs,
    readInitialGain,
    readInitialVisibility,
    redirect,
    RequestError,
    resolveIssuerOrigin,
} from "./http.js";
import indexDocument from "./index-document.js";
import { readAsset, readAssetBytes, sendAsset } from "./static-assets.js";

/** @typedef {import("../types/module.js").XrModulePort} XrModulePort */
/** @typedef {import("./static-assets.js").LoadedAsset} LoadedAsset */
/**
 * @typedef {{
 *   readonly appName: string | null,
 *   readonly initialGain: number | null,
 *   readonly initialVisibility: "on" | "passive" | "off" | null,
 *   readonly calloutMs: number | null,
 *   readonly notificationsUrl: string | null,
 * }} DocumentKnobs
 */
/**
 * @typedef {{
 *   start: (knobs: DocumentKnobs) => Promise<void>,
 *   snapshot: () => Promise<{ documents: Documents, resources: ReadonlyMap<string, LoadedAsset> }>,
 *   close?: () => Promise<void> | void,
 * }} ModuleAssetSource
 */

/** {§xr-assets} @returns {ModuleAssetSource} */
function productionAssets() {
    /** @type {{ documents: Documents, resources: ReadonlyMap<string, LoadedAsset> } | null} */
    let loaded = null;
    return {
        async start({ appName, initialGain, initialVisibility, calloutMs, notificationsUrl }) {
            /** @type {import("./static-assets.js").AssetEntry[]} */
            const inventory = JSON.parse(await readFile(new URL("../dist/assets.json", import.meta.url), "utf8"));
            const resources = new Map(await Promise.all(inventory.map(async ([pathname, file, mediaType, encoded]) => /** @type {const} */ ([
                pathname,
                await readAsset(file, mediaType, encoded),
            ]))));
            const root = resources.get("/xr/index.html");
            if (root === undefined) {
                throw new Error("The XR asset inventory must include /xr/index.html.");
            }
            const rootHtml = (await readAssetBytes(root)).toString("utf8");
            const stylesheetPath = Documents.stylesheet(rootHtml);
            const stylesheetAsset = resources.get(stylesheetPath);
            if (!stylesheetAsset || stylesheetAsset.mediaType !== "text/css") {
                throw new Error("The XR stylesheet is absent from the asset inventory.");
            }
            const documents = new Documents(rootHtml, {
                appName,
                initialGain,
                initialVisibility,
                calloutMs,
                notificationsUrl,
            });
            loaded = { documents, resources };
        },
        async snapshot() {
            if (loaded === null) throw new Error("XR assets must be loaded before serving requests.");
            return loaded;
        },
    };
}

/**
 * {§xr-host} {§xr-route-settlement} {§xr-configuration} {§xr-package}
 * @param {ModuleAssetSource} [assets]
 * @returns {import("@plurnk/plurnk-modules").DaemonModule<unknown, XrModulePort> & {
 *   readonly surfaces: readonly import("../types/module.js").XrHttpModuleSurface[],
 * }}
 */
export default function createModule(assets = productionAssets()) {
    /** @type {import("@plurnk/plurnk-modules").ContainedConfiguration[]} */
    const contained = [];
    /** @template T @param {() => T} read @returns {T | null} */
    const contain = (read) => {
        try { return read(); }
        catch (error) {
            if (!(error instanceof ConfigurationError)) throw error;
            contained.push({ key: error.key, message: error.message });
            return null;
        }
    };

    const appName = contain(() => readAppName());
    const initialGain = contain(() => readInitialGain());
    const initialVisibility = contain(() => readInitialVisibility());
    const calloutMs = contain(() => readCalloutMs());
    const endpoint = contain(() => parseNotificationsEndpoint(process.env.PLURNK_ACP_URL));

    const surfaces = contained.length === 0 && appName !== null
        ? Object.freeze([
            Object.freeze({
                id: "xr",
                path: "/xr/",
                label: appName,
                glyph: "🥽",
            }),
        ])
        : Object.freeze([]);

    let stopped = false;
    /** @type {Set<Promise<void>>} */
    const requests = new Set();
    const stop = () => { stopped = true; };

    return {
        mounts: ["/xr"],
        surfaces,
        contained: Object.freeze(contained),
        setup() {},
        async start(seam) {
            await assets.start({
                appName,
                initialGain,
                initialVisibility,
                calloutMs,
                notificationsUrl: endpoint?.notificationsUrl ?? null,
            });

            /** @param {import("node:http").IncomingMessage} req */
            const responseHeadersFor = (req) => privateHeadersFor({
                acpHttpOrigin: endpoint?.acpHttpOrigin ?? null,
                issuerOrigin: resolveIssuerOrigin(seam.credentials?.face?.() ?? null, req),
            });

            /**
             * @param {import("node:http").IncomingMessage} req
             * @param {import("node:http").ServerResponse} res
             */
            const serve = async (req, res) => {
                const { documents, resources } = await assets.snapshot();
                const rawUrl = req.url ?? "/xr/";
                const qsIndex = rawUrl.indexOf("?");
                const pathname = qsIndex >= 0 ? rawUrl.slice(0, qsIndex) : rawUrl;
                const qs = qsIndex >= 0 ? rawUrl.slice(qsIndex) : "";
                const headers = responseHeadersFor(req);

                try {
                    if (req.method !== "GET" && req.method !== "HEAD") {
                        res.setHeader("allow", "GET, HEAD");
                        throw new RequestError(405, "Use GET or HEAD for this resource.");
                    }

                    if (pathname === "/xr") {
                        redirect(res, `/xr/${qs}`, headers);
                        return;
                    }

                    const resolvedPath = indexDocument(pathname);
                    if (resolvedPath === "/xr/index.html") {
                        if (
                            appName === null
                            || initialGain === null
                            || initialVisibility === null
                            || calloutMs === null
                            || endpoint === null
                        ) {
                            throw new RequestError(
                                503,
                                "The XR surface is unavailable because its configuration is invalid.",
                            );
                        }
                        const body = documents.launch();
                        res.writeHead(200, {
                            ...headers,
                            "content-type": "text/html; charset=utf-8",
                            "content-length": body.byteLength,
                        });
                        res.end(req.method === "HEAD" ? undefined : body);
                        return;
                    }

                    const resource = resources.get(resolvedPath);
                    if (resource === undefined) {
                        throw new RequestError(404, "The requested XR page or resource does not exist.");
                    }
                    await sendAsset(req, res, resource);
                } catch (error) {
                    if (!(error instanceof RequestError)) throw error;
                    const body = documents.error(error.status, error.message);
                    res.writeHead(error.status, {
                        ...headers,
                        "content-type": "text/html; charset=utf-8",
                        "content-length": body.byteLength,
                    });
                    res.end(req.method === "HEAD" ? undefined : body);
                }
            };

            // {§xr-route-settlement} Every admitted handler retains host resources until settlement.
            seam.registerHttpRoute("/xr", async (req, res) => {
                if (stopped) {
                    const body = Buffer.from(JSON.stringify(Problems.create(
                        "xr",
                        "service-stopping",
                        503,
                        "The PLURNK service is shutting down.",
                    )));
                    res.writeHead(503, {
                        ...privateHeaders,
                        "content-type": "application/problem+json",
                        "content-length": body.byteLength,
                    });
                    res.end(req.method === "HEAD" ? undefined : body);
                    req.resume();
                    return;
                }
                const request = serve(req, res);
                requests.add(request);
                try { await request; }
                finally { requests.delete(request); }
            });
        },
        stop,
        async close() {
            stop();
            const cleanup = new AsyncDisposableStack();
            cleanup.defer(() => assets.close?.());
            cleanup.defer(async () => { await Promise.allSettled(requests); });
            await cleanup.disposeAsync();
        },
    };
}
