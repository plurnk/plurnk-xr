import { defineConfig } from "eslint/config";
import js from "@eslint/js";
import globals from "globals";
import otm from "on_the_money/eslint-config";
import noUnsanitized from "eslint-plugin-no-unsanitized";

// {§xr-launch-shell} Enforce OTM discipline on the 2D shell and forbid OTM/DOM coupling inside xr/engine/.
export default defineConfig(
    { ignores: ["dist/**"] },
    {
        files: ["**/*.{js,mjs}"],
        extends: [js.configs.recommended],
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules: {
            "no-var": "error",
            "prefer-const": "error",
            "no-throw-literal": "error",
            "eqeqeq": ["error", "always", { null: "ignore" }],
            "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "all", ignoreRestSiblings: true }],
        },
    },
    {
        files: ["src/**/*.js", "scripts/**/*.mjs", "*.js"],
        languageOptions: { globals: globals.nodeBuiltin },
    },
    {
        files: ["test/**/*.js"],
        languageOptions: { globals: { ...globals.nodeBuiltin, ...globals.browser } },
    },
    {
        files: ["xr/*.js"],
        languageOptions: { globals: globals.browser },
        extends: [otm, noUnsanitized.configs.recommended],
    },
    {
        files: ["xr/engine/**/*.js"],
        languageOptions: { globals: globals.browser },
        extends: [noUnsanitized.configs.recommended],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [{
                    group: ["on_the_money", "on_the_money/*"],
                    message: "Keep xr/engine/ pure WebXR/WebGL/Web Audio JS with zero OTM coupling.",
                }],
            }],
            "no-restricted-globals": ["error", {
                name: "document",
                message: "Keep xr/engine/ DOM-free; use OffscreenCanvas for procedural textures.",
            }],
        },
    },
);
