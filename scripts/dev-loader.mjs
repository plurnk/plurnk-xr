import { registerHooks } from "node:module";

// {§xr-assets} Preload hook (`node --import /path/to/plurnk-xr/scripts/dev-loader.mjs`)
// redirecting `@plurnk/plurnk-xr` imports to this live source checkout.
const devModuleUrl = new URL("./dev-module.mjs", import.meta.url).href;
const manifestUrl = new URL("../package.json", import.meta.url).href;

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "@plurnk/plurnk-xr/module") return { url: devModuleUrl, shortCircuit: true };
        if (specifier === "@plurnk/plurnk-xr/package.json") return { url: manifestUrl, shortCircuit: true };
        return nextResolve(specifier, context);
    },
});
