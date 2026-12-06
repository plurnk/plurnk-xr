# @plurnk/plurnk-xr

## 1.0.5

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk/issues).

### Patch Changes

- **Dependencies & public issue tracker alignment (`#17`, `#18`):** Upgrade `on_the_money` to `^0.18.0`, bump `@plurnk/plurnk-meta` (`^4.3.0`) and `@plurnk/plurnk-contracts` (`^12.2.0`) floors for `@plurnk/plurnk-service` `11.2.0`, and point `bugs.url` to the unified public issue tracker (`https://github.com/plurnk/plurnk/issues`).

## 1.0.4

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk-xr/issues).

### Patch Changes

- **Bounded OIDC refresh/Web-Lock deadlines & Watch Plane alignment (`#14`, `#15`, `#16`):** Bound OIDC token HTTP and Web Lock waits under `@plurnk/plurnk-contracts` `^12.1.0` `BrowserOAuthClientOptions.timeoutMs` with isolated caller `AbortSignal` handling, clean up Watch Plane SSE subscriptions on teardown, and unify `deps-waivers.json`, version-range grammar, `allowScripts`, and `@plurnk/plurnk-meta` `^4.2.0` policy checks.

## 1.0.3

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk-xr/issues).

### Patch Changes

- **Platform `11.0.0` peer compatibility & tooling (`#12`, `#13`):** Widen `@plurnk/plurnk-contracts` peer dependency range (`^11.0.0 || ^12.0.0`) for `@plurnk/plurnk-service` `11.0.0`, and bump `on_the_money` (`0.17.0`) and `stylelint` (`18.2.0`).

## 1.0.2

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk-xr/issues).

### Patch Changes

- **Quiet `/xr` mount without header launcher advertisement (`#11`):** Omit `surfaces` from `createModule()` (and remove `XrHttpModuleSurface`) so `@plurnk/plurnk-web` renders no `🥽` top-bar icon while keeping `/xr` and `/xr/*` mounted and authenticated for direct dogfooding with zero additional configuration keys.

## 1.0.1

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk-xr/issues).

### Patch Changes

- **Mobile/Cardboard `local` reference-space floor offset & runtime status copy (`#10`):** Shift fallback `local` reference spaces by `{ x: 0, y: -1.35, z: 0 }` via `getOffsetReferenceSpace` so non-floor-tracked runtimes preserve eye-level constellation elevation and `(0, 1.35, 0)` spatial-audio listener height, and broaden the `2d` status line from `"WebXR headset not detected."` to `"No WebXR VR or AR runtime detected."`.

## 1.0.0

> Bare `#N` issue citations reference our development forge rather than GitHub issues; open bug reports and questions on [GitHub issues](https://github.com/plurnk/plurnk-xr/issues).

### Major Changes

- **Daemon module & auto-discovery (`#2`, `#7`, `#8`):** Ship `@plurnk/plurnk-xr` (`"plurnk": { "kind": "module", "export": "./module" }`) mounting `/xr` and `/xr/*` on [`@plurnk/plurnk-service`](https://github.com/plurnk/plurnk-service), advertising `surfaces: [{ id: "xr", path: "/xr/", label, glyph: "🥽" }]` on `/acp` `initialize`, negotiating pre-compressed `.br`/`.gz` assets, containing invalid `PLURNK_XR_*` configuration, and maintaining `@plurnk/plurnk-meta` as the sole runtime dependency.
- **Watch Plane salience reducer & peripheral topology (`#3`, `#8`):** Stream all 21 `GET /notifications` Watch Plane event types over `on_the_money/live` `sse()` with zero `/acp` connections, Web Locks (`plurnk:oauth:refresh:<origin>`) + `BroadcastChannel` cross-tab OAuth 2.1 coordination, PKCE `S256` sign-in recovery, equal-luminance OKLCH workspace identity ring (`palette.js`), and slot-pinned peripheral wing topology (`topology.js`) keeping the `±28°` front 2D window corridor clear.
- **Salience-separated Web Audio HRTF spatializer (`#4`):** Bind HRTF `PannerNode` `(x, y, z)` coordinates 1:1 to peripheral constellation orbs with consonant D-major add6/add9 workspace timbre registers, live `XRViewerPose` head orientation tracking, refractory activity rate-limiting, and `0.25 Hz` breathing `sus4` open-gate suspensions.
- **Direct WebXR/WebGL2 constellation & 3D-glasses airlock (`#5`):** Minimalist 2D airlock (`/xr/`) featuring the 3D-glasses Plurnk hamster and independent **Enter VR** / **Enter AR** controls, zero-3D-library `#version 300 es` instanced SDF sphere billboards and gradient tether filaments, and physical `xr-standard` `tracked-pointer` controller grab, thumbstick depth, and `X`/`Y` visibility/mute quick toggles.
