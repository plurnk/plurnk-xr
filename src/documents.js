import { readFile } from "node:fs/promises";
import { escapeHtml } from "./http.js";

const XR_PACKAGE_VERSION = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
).version;

const STYLESHEET_LINK_PATTERN = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/iu;

/**
 * Normalize an `otm-build` stylesheet `href` (such as `assets/index.<hash>.css` or `/xr/assets/...`)
 * into its canonical `/xr/...` inventory pathname.
 * @param {string} rawHref
 * @returns {string}
 */
function toXrInventoryPath(rawHref) {
    if (rawHref.startsWith("/xr/")) return rawHref;
    return `/xr/${rawHref.replace(/^\.?\//u, "")}`;
}

/**
 * {§xr-launch-shell} Stamp resolved module configuration onto the `otm-build` `/xr/` launch HTML
 * and render standalone HTML error documents without inline scripts or styles.
 */
export default class Documents {
    /** @type {Buffer | null} */
    #shell = null;
    /** @type {string} */
    #stylesheetPath;
    /** @type {string} */
    #appName;

    /**
     * Extract the canonical `/xr/...` stylesheet inventory path from built `index.html`.
     * @param {string} html
     * @returns {string}
     */
    static stylesheet(html) {
        const match = STYLESHEET_LINK_PATTERN.exec(html);
        if (!match) {
            throw new Error("The built XR index.html must include a compiled stylesheet link.");
        }
        return toXrInventoryPath(match[1]);
    }

    /**
     * @param {string} rootHtml
     * @param {{
     *   readonly appName: string | null,
     *   readonly initialGain: number | null,
     *   readonly initialVisibility: "on" | "passive" | "off" | null,
     *   readonly calloutMs: number | null,
     *   readonly notificationsUrl: string | null,
     * }} config
     */
    constructor(rootHtml, { appName, initialGain, initialVisibility, calloutMs, notificationsUrl }) {
        this.#stylesheetPath = Documents.stylesheet(rootHtml);
        this.#appName = appName ?? "Plurnk XR";

        if (
            appName !== null
            && initialGain !== null
            && initialVisibility !== null
            && calloutMs !== null
            && notificationsUrl !== null
        ) {
            const escapedName = escapeHtml(appName);
            const escapedNotifUrl = escapeHtml(notificationsUrl);
            const escapedVersion = escapeHtml(String(XR_PACKAGE_VERSION));
            const gainAttr = String(initialGain);
            const calloutAttr = String(calloutMs);

            let stamped = rootHtml.replace(
                /<html\b([^>]*)>/iu,
                (_whole, attrs) =>
                    `<html${attrs} data-app-name="${escapedName}" data-notifications-url="${escapedNotifUrl}" data-callout-ms="${calloutAttr}" data-xr-version="${escapedVersion}">`,
            );
            stamped = stamped.replace(
                /<body\b([^>]*)>/iu,
                (_whole, attrs) => {
                    const cleaned = attrs
                        .replace(/\s*\bdata-gain="[^"]*"/iu, "")
                        .replace(/\s*\bdata-visibility="[^"]*"/iu, "");
                    return `<body${cleaned} data-gain="${gainAttr}" data-visibility="${initialVisibility}">`;
                },
            );
            stamped = stamped.replace(
                /<title>[^<]*<\/title>/iu,
                `<title>${escapedName}</title>`,
            );
            stamped = stamped.replace(
                /<h1 data-app-title(?:="")?>[^<]*<\/h1>/iu,
                `<h1 data-app-title>${escapedName}</h1>`,
            );
            stamped = stamped.replace(
                /(<input\b[^>]*\bid="xr-gain"[^>]*\bvalue=")\d+(")/iu,
                `$1${gainAttr}$2`,
            );
            stamped = stamped.replace(
                /<span data-text="gain">[^<]*<\/span>/iu,
                `<span data-text="gain">${gainAttr}</span>`,
            );
            stamped = stamped.replaceAll(
                /(<button\b[^>]*\bdata-visibility-option="(on|passive|off)"[^>]*\baria-pressed=")(?:true|false)(")/giu,
                (_whole, prefix, mode, suffix) =>
                    `${prefix}${String(mode).toLowerCase() === initialVisibility ? "true" : "false"}${suffix}`,
            );
            this.#shell = Buffer.from(stamped, "utf8");
        }
    }

    /** @returns {Buffer} */
    launch() {
        if (this.#shell === null) {
            throw new Error("Launch shell requested while XR configuration is invalid.");
        }
        return this.#shell;
    }

    /**
     * @param {number} status
     * @param {string} message
     * @returns {Buffer}
     */
    error(status, message) {
        const escapedTitle = escapeHtml(`${status} — ${this.#appName}`);
        const escapedMessage = escapeHtml(message);
        const escapedStylesheet = escapeHtml(this.#stylesheetPath);
        const html = [
            "<!doctype html>",
            "<html lang=\"en\">",
            "<head>",
            "  <meta charset=\"utf-8\">",
            "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
            `  <title>${escapedTitle}</title>`,
            `  <link rel="stylesheet" href="${escapedStylesheet}">`,
            "</head>",
            "<body>",
            "  <main data-xr-error>",
            `    <h1>${status}</h1>`,
            `    <p>${escapedMessage}</p>`,
            "  </main>",
            "</body>",
            "</html>",
            "",
        ].join("\n");
        return Buffer.from(html, "utf8");
    }
}
