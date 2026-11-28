# XR module specification

## §xr-host Hosting and `/xr` mount

`@plurnk/plurnk-xr` is an independently packaged optional Plurnk daemon module
designed for inclusion in `@plurnk/plurnk-service` `optionalDependencies`.
`@plurnk/plurnk-xr/module` exports a zero-argument `DaemonModule` factory that
claims `mounts: ["/xr"]` and registers `/xr` on the daemon's existing HTTP
listener at `start()`. It owns no listener, process, database, or session
lifecycle.

| Installation | Behavior |
| :--- | :--- |
| `@plurnk/plurnk-xr` composed | Claims and serves `/xr` and `/xr/*` while leaving `/` (`@plurnk/plurnk-web`), `/acp`, `/mcp`, and `/notifications` untouched. |
| Omitted (`npm install --omit=optional`) | Absent from daemon composition; `/xr` remains unclaimed. |

## §xr-route-settlement Shutdown admission and route settlement

| Boundary | Contract |
| :--- | :--- |
| `stop()` | Refuses every subsequent request to `/xr` with a private `503` RFC 9457 Problem (`xr/service-stopping`) before reading assets, omitting the response body on `HEAD` and draining the request stream. Already admitted requests continue until their handlers settle. |
| `close()` | Invokes `stop()`, joins all admitted in-flight route handlers (`Promise.allSettled`), and releases any injected asset source (`assets.close?.()`). Safe to call without a preceding `stop()` or completed `start()`. |
| Errors | Unexpected handler rejections still propagate to the HTTP host; joining in-flight requests in `close()` never masks cleanup failures or leaves admitted work running after `close()` resolves. |

## §xr-configuration Configuration boundary and containment

| Knob | Owner | Contract |
| :--- | :--- | :--- |
| `PLURNK_XR_APP_NAME` | `.env.defaults` | Trimmed non-empty string (`1`–`100` characters, no Unicode control characters) stamped on `<title>`, `<h1 data-app-title>`, and `<html data-app-name>`. |
| `PLURNK_XR_INITIAL_GAIN` | `.env.defaults` | Integer percentage `0`–`100` read through `@plurnk/plurnk-meta` `Knob.integer` with no inline fallback, stamped on `<body data-gain>`, `<span data-text="gain">`, and `#xr-gain`. |
| `PLURNK_ACP_URL` | Daemon / operator environment | Optional same-origin path or `http(s):` URL (without embedded credentials or fragments) from which `/xr` derives the daemon `/notifications` URL (`data-notifications-url` on `<html>`) and external `connect-src` origin; empty or unset selects same-origin `/notifications`. |

Invalid values for `PLURNK_XR_APP_NAME`, `PLURNK_XR_INITIAL_GAIN`, or
`PLURNK_ACP_URL` are recorded in `module.contained` (`{ key, message }`) and
answer `503` HTML error documents on `/xr/` document routes without failing
daemon boot or interfering with other daemon mounts. Missing `.env.defaults`
floor keys throw at startup rather than substituting hidden defaults.

## §xr-assets Static resource inventory and index resolution

| Request | Resolution |
| :--- | :--- |
| `GET /xr[?query]` | `303` redirect to `/xr/[?query]` so relative `assets/*` references inside `otm-build` HTML resolve beneath `/xr/`. |
| `GET /xr/`, `GET /xr/index.html` | Serves the configured 2D launch shell HTML (`200`, `text/html; charset=utf-8`). |
| `GET /xr/assets/<build-generated-name>` | Serves the `otm-build`-compiled JavaScript or 5-S CSS asset from `dist/assets.json`. |
| `GET /xr/vendor/OTM-LICENSE.txt` | Serves the bundled `on_the_money` MIT license attribution. |
| `HEAD` on any served path | Same status and headers as `GET`, with an empty body. |
| Unlisted path under `/xr/*` | `404` HTML error document, never a SPA fallback to `index.html` or a filesystem path lookup. |
| Method other than `GET` or `HEAD` | `405` HTML error document with `Allow: GET, HEAD`. |

Query strings do not alter asset lookup. Every asset and encoded representation
listed in `dist/assets.json` is verified as a regular file during `start()`
before routes serve traffic, and bytes are read on demand from the OS page cache
rather than pinned in private heap memory.

## §xr-asset-encoding Pre-compressed static content encoding

| Boundary | Contract |
| :--- | :--- |
| Build | Runs `otm-build ./xr --out ./dist`, retains the identity file for every emitted asset, and generates `.br` (Brotli) and `.gz` (gzip) sidecars for non-HTML assets only when strictly smaller than the original. Sidecars are referenced inside `dist/assets.json`, never exposed as public URLs. |
| Negotiation | Negotiates `Accept-Encoding` per RFC 9110 §12.5.3 (`q=` weights, `x-gzip` alias, `*` wildcard, and explicit `q=0` exclusions) with zero third-party runtime dependencies. Absent or empty `Accept-Encoding` selects `identity`; ties select the smallest representation; when all available representations are excluded (`q=0`), responds `406` HTML error document. |
| Headers | Appends `Accept-Encoding` to `Vary`, sets `Content-Encoding` only when non-identity is selected, sets `Content-Length` to the chosen representation's byte length, and sets `X-Content-Type-Options: nosniff`. Dynamic shell and error HTML documents are served uncompressed with `Cache-Control: no-store`. |

## §xr-browser-security Browser security headers and Secure Context posture

Dynamic `/xr/` documents, redirects, and error responses emit:

- `Cache-Control: no-store`
- `Referrer-Policy: no-referrer`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Permissions-Policy: xr-spatial-tracking=(self)`
- `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' [<acpHttpOrigin>] [<issuerOrigin>]; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`

When `PLURNK_AUTH_ISSUER` or the daemon credential authority face exposes an
external `http(s):` issuer origin (honoring loopback `X-Forwarded-Host` before
`Host`), `connect-src` includes that origin. No inline scripts or inline styles
are emitted.

In the browser, `xr/engine/posture.js` checks `isSecureContext` before reading
`navigator.xr`: on non-secure HTTP origins (such as unencrypted LAN IPs), the
shell writes `the("xr-posture", "2d-insecure")` and reveals the HTTPS /
`localhost` guidance via `@layer state` CSS rather than failing silently.

## §xr-launch-shell OTM 2D launch shell and `xr/engine/` firewall

The `/xr/` document uses `on_the_money` (`the`, `on`, and the 5-S `@layer schema, scheme, structure, style, state;` green stylesheet substrate) for the flat 2D ambient monitor shell while isolating WebXR/WebGL/Web Audio plumbing inside `xr/engine/`:

- `<html data-app-name data-notifications-url data-xr-version>` and `<body data-xr-posture data-audio-muted data-gain>`
- `<canvas id="xr-peripheral-canvas">` passive visual field (`pointer-events: none`)
- Capability-revealed `[data-action="enter-xr"]` controls (`immersive-ar` first, falling back to `immersive-vr`, hidden in `2d` and `2d-insecure` postures via `@layer state` CSS)
- `<button data-action="toggle-audio" type="button" aria-pressed="false">` user-gesture audio toggle persisted under namespace `plurnk-xr`
- `<input id="xr-gain" type="range" min="0" max="100">` master gain control projecting into `<span data-text="gain">` and persisted under namespace `plurnk-xr`
- ESLint enforces the boundary mechanically: `xr/*.js` satisfies `on_the_money/eslint-config`, `otm-lint`, and `stylelint`, whereas `xr/engine/**/*.js` is forbidden from importing `on_the_money` or accessing `document`.

## §xr-package Lean optional package contract

To remain small and dependency-clean enough for default inclusion in
`@plurnk/plurnk-service` `optionalDependencies`:

- Runtime `dependencies` contain `@plurnk/plurnk-meta` only (zero third-party runtime packages).
- `peerDependencies` declare `@plurnk/plurnk-contracts` and `@plurnk/plurnk-modules`.
- Authoring, bundling, and verification tools (`on_the_money`, `esbuild`, `linkedom`, `stylelint`, `typescript`, `eslint`, `@plurnk/plurnk-spec-check`) stay exclusively in `devDependencies`.
- `package.json#exports` exposes `./module` (`types` + `default`) and `./package.json`, and `package.json#files` ships `.env.defaults`, `types/module.d.ts`, `src/*.js`, `dist/`, `README.md`, `ARCHITECTURE.md`, `SPEC.md`, and `LICENSE`.
