import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { builtinModules } from "node:module";
import { promisify } from "node:util";
import { test } from "node:test";

const execFileAsync = promisify(execFile);

test("{§xr-package} runtime dependencies remain strictly @plurnk/plurnk-meta and xr/engine stays OTM-free", async () => {
    const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.deepEqual(
        Object.keys(manifest.dependencies ?? {}),
        ["@plurnk/plurnk-meta"],
        "zero third-party runtime dependencies so default optionalDependencies bundling stays featherweight",
    );
    assert.deepEqual(Object.keys(manifest.peerDependencies ?? {}).toSorted(), [
        "@plurnk/plurnk-contracts",
        "@plurnk/plurnk-modules",
    ]);

    const declared = new Set([
        ...Object.keys(manifest.dependencies ?? {}),
        ...Object.keys(manifest.peerDependencies ?? {}),
    ]);
    const srcDir = new URL("../src/", import.meta.url);
    /** @type {string[]} */
    const undeclared = [];
    for (const name of (await readdir(srcDir)).filter((file) => file.endsWith(".js")).toSorted()) {
        const source = await readFile(new URL(name, srcDir), "utf8");
        for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"'./][^"']*)["']/gu)) {
            if (specifier.startsWith("node:") || builtinModules.includes(specifier)) continue;
            const pkg = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
            if (!declared.has(pkg)) undeclared.push(`${name}: ${pkg}`);
        }
    }
    assert.deepEqual(undeclared, []);

    const engineDir = new URL("../xr/engine/", import.meta.url);
    /** @type {string[]} */
    const engineExternalImports = [];
    for (const name of (await readdir(engineDir)).filter((file) => file.endsWith(".js")).toSorted()) {
        const source = await readFile(new URL(name, engineDir), "utf8");
        for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"'./][^"']*)["']/gu)) {
            engineExternalImports.push(`${name}: ${specifier}`);
        }
    }
    assert.deepEqual(engineExternalImports, [], "xr/engine modules use pure Web APIs with zero OTM/third-party coupling");
});

test("{§xr-package} package exports, .env.defaults floor, and packed tarball stay complete and compact", async () => {
    const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.deepEqual(manifest.plurnk, {
        kind: "module",
        export: "./module",
    });
    assert.deepEqual(manifest.exports, {
        "./module": {
            types: "./types/module.d.ts",
            default: "./src/module.js",
        },
        "./package.json": "./package.json",
    });

    const defaults = await readFile(new URL("../.env.defaults", import.meta.url), "utf8");
    assert.match(defaults, /^PLURNK_XR_APP_NAME="Plurnk XR"$/mu);
    assert.match(defaults, /^PLURNK_XR_INITIAL_GAIN=35$/mu);
    assert.match(defaults, /^PLURNK_XR_INITIAL_VISIBILITY=on$/mu);
    assert.match(defaults, /^PLURNK_XR_CALLOUT_MS=8000$/mu);

    const { stdout } = await execFileAsync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], {
        cwd: new URL("../", import.meta.url),
    });
    const parsed = JSON.parse(stdout);
    const packResult = Array.isArray(parsed) ? parsed[0] : (parsed[manifest.name] ?? parsed);
    assert.ok(packResult);
    const packedPaths = new Set(packResult.files.map((entry) => entry.path));
    for (const required of [
        ".env.defaults",
        "types/module.d.ts",
        "src/module.js",
        "dist/assets.json",
        "dist/index.html",
        "dist/icons/plurnk-3d.svg",
        "dist/icons/NOTO-NOTICE.txt",
        "dist/icons/APACHE-2.0.txt",
        "dist/vendor/OTM-LICENSE.txt",
        "README.md",
        "ARCHITECTURE.md",
        "SPEC.md",
        "LICENSE",
    ]) {
        assert.ok(packedPaths.has(required), `packed tarball includes ${required}`);
    }
    for (const entry of packedPaths) {
        assert.ok(!entry.startsWith("test/"), `test file ${entry} excluded from tarball`);
        assert.ok(!entry.startsWith("xr/"), `raw frontend source ${entry} excluded from tarball`);
    }
    // Tarball ships identity + .br + .gz sidecars, Node module, and docs with zero runtime deps (< 160 KiB).
    assert.ok(
        packResult.size < 163_840,
        `packed tarball (${packResult.size} bytes) stays under 160 KiB`,
    );
});

test("{§xr-package} deps:check enforces caret range grammar, single-major peers, and allowScripts", async () => {
    const { evaluateDepsPolicy, runDepsCheck } = await import("../scripts/deps-check.mjs");
    assert.deepEqual(await runDepsCheck(), []);

    const [policyRaw, manifestRaw, lockfileRaw] = await Promise.all([
        readFile(new URL("../deps-waivers.json", import.meta.url), "utf8"),
        readFile(new URL("../package.json", import.meta.url), "utf8"),
        readFile(new URL("../package-lock.json", import.meta.url), "utf8"),
    ]);
    const policy = JSON.parse(policyRaw);
    const manifest = JSON.parse(manifestRaw);
    const lockfile = JSON.parse(lockfileRaw);

    const exactDev = structuredClone(manifest);
    exactDev.devDependencies.esbuild = "0.28.2";
    assert.ok(
        evaluateDepsPolicy({ policy, manifest: exactDev, lockfile })
            .some((v) => v.includes("devDependencies.esbuild requires caret range '^x.y.z'")),
    );

    const unionPeer = structuredClone(manifest);
    unionPeer.peerDependencies["@plurnk/plurnk-contracts"] = "^11.0.0 || ^12.0.0";
    assert.ok(
        evaluateDepsPolicy({ policy, manifest: unionPeer, lockfile })
            .some((v) => v.includes("peerDependencies.@plurnk/plurnk-contracts requires single-major caret range")),
    );

    const unreviewedScript = structuredClone(lockfile);
    unreviewedScript.packages["node_modules/native-addon"] = { version: "1.0.0", hasInstallScript: true };
    assert.ok(
        evaluateDepsPolicy({ policy, manifest, lockfile: unreviewedScript })
            .some((v) => v.includes("allowScripts does not review install script for native-addon@1.0.0")),
    );
});
