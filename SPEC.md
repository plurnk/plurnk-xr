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
| `PLURNK_XR_INITIAL_VISIBILITY` | `.env.defaults` | Case-insensitive enum `on \| passive \| off` read through `Knob.text`, stamped on `<body data-visibility>` and selecting the initial constellation visibility posture when no persisted preference exists. |
| `PLURNK_XR_CALLOUT_MS` | `.env.defaults` | Integer duration `1000`–`60000` milliseconds read through `Knob.integer`, stamped on `<html data-callout-ms>` to bound transient reply/termination callout lifetime while open review gates remain pinned. |
| `PLURNK_ACP_URL` | Daemon / operator environment | Optional same-origin path or `http(s):` URL (without embedded credentials or fragments) from which `/xr` derives the daemon `/notifications` URL (`data-notifications-url` on `<html>`) and external `connect-src` origin; empty or unset selects same-origin `/notifications`. |

Invalid values for `PLURNK_XR_*` or `PLURNK_ACP_URL` are recorded in
`module.contained` (`{ key, message }`) and answer `503` HTML error documents on
`/xr/` document routes without failing daemon boot or interfering with other
daemon mounts. Missing `.env.defaults` floor keys throw at startup rather than
substituting hidden defaults.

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

## §xr-watch-plane Watch Plane SSE client, auth postures, and salience reducer

`/xr/` replicates workspace, session, child-lineage, and human-gate state over
`GET /notifications` (`DaemonNotificationEnvelope.json`) with zero `/acp` calls:

| Aspect | Contract |
| :--- | :--- |
| Transport & auth (`xr/watch-client.js`, `xr/auth.js`) | Streams all 21 Watch Plane event types via `on_the_money/live` `sse()` (`fetch`-SSE mode with `Last-Event-ID` replay). Loopback and BFF cookie deployments send `{}` extra headers (`same-origin` credentials); when `localStorage["plurnk_oidc_grant"]` holds a grant matching the notifications origin, attaches `Authorization: Bearer <accessToken>` (refreshing via `refresh_token` before expiry and reacting to cross-tab `storage` events). Unrecoverable `401`/`403` responses stop retrying and transition `connection` to `signed-out`. |
| Homomorphic level state (`xr/engine/watch-store.js`) | `notifications/snapshot` hydrates non-archived workspaces, `origin === "model"` sessions (`root`, `work`, `fork`), and open review gates (`ProposalProjection` with `disposition.decision === "review"`, `ClientInteractionProjection`) with canonical `<workspace>#<session>` addresses and concise single-line summaries (`subject.command` / `subject.title` / `request.message`). Active lifecycles (`running`, `queued`, `parked`) are always retained alongside `gates > 0`; `loop/started` materializes embedded `data.session` snapshots in place when a previously omitted session wakes, falling back to `resyncRequired` only when an unknown session delta arrives without `data.session` while `state.omitted > 0`. |
| Edge salience cues (`SalienceCue[]`) | `notifications/snapshot` emits `cues: []` so historical sessions never trigger arrival chimes or toasts on connect. Live deltas emit typed cues: `activity` (`loop/started`, `stream/concluded`), `gate-opened` (`loop/proposal` review, `loop/interaction`), `gate-settled` (`loop/gate-settled`), `replied` (`session/replied`), `terminated` (`loop/parked`, `loop/terminated`), and `notice` (`notice/event`). |

## §xr-spatial-topology OKLCH palette, cylindrical constellation, and callout queue

`xr/engine/palette.js` and `xr/engine/topology.js` compute one input-agnostic
spatial frame shared 1:1 by Web Audio HRTF `PannerNode`s and WebXR/WebGL2/2D
renderers:

| Aspect | Contract |
| :--- | :--- |
| OKLCH workspace ring (`palette.js`) | Assigns each workspace a deterministic slot (`0`–`7`) on an equal-luminance OKLCH cool/mid ring (Teal, Azure, Emerald, Violet, Cyan, Magenta, Mint, Indigo; `L = 0.74, C = 0.155`) with precomputed linear-gamut-clamped sRGB `[r, g, b]` floats and matching harmonic timbre slot. Amber (`75°`) and Crimson (`25°`) are excluded from workspace identity and reserved for `SEMANTIC_PALETTE.gate` and `SEMANTIC_PALETTE.failed`. |
| Peripheral wings & parent-relative offsets (`topology.js`) | Default workspace hubs claim persistent alternating left/right peripheral wing slots outside the `±28°` front foveal corridor in right-handed `local-floor` meters ($x = r \sin\theta$, $y = \text{elevation}$, $z = -r \cos\theta$). Root sessions store $(\Delta\theta, \Delta y, \Delta r)$ relative to their workspace hub (omitting untouched empty draft root sessions); `work`/`fork` children store $(\Delta\theta, \Delta y, \Delta r)$ relative to their parent session. Moving a workspace hub (`setWorkspaceAnchor`) moves all tethered descendants rigidly; moving a session (`setSessionOffset`) moves that session and its children; `exportLayout` / `importLayout` persist overrides by canonical name. |
| Visibility modes (`on \| passive \| off`) | `on` renders active/gated nodes at `1.0` and resting nodes at `0.28` opacity; `passive` renders only active, gated, or recently pulsed nodes (plus their tether ancestors) at `1.0` and fades quiet nodes to `0`; `off` sets visual `targetOpacity = 0` while preserving 3D `(x, y, z)` coordinates for spatial audio. |
| Callout queue | Open gates produce **pinned** callouts (`pinned: true, expiresAtMs: null`) at their session's `(x, y, z)` that clear immediately upon gate settlement or termination. Live `replied`, `terminated` (`status !== 202`), and `notice` cues enqueue transient callouts (`expiresAtMs = nowMs + calloutMs`, bounded to at most `4` concurrent transient cards without evicting pinned gates). |

## §xr-spatial-audio Salience-separated Web Audio HRTF spatializer

`xr/engine/audio.js` synthesizes spatialized Web Audio cues with zero external
audio assets or runtime dependencies:

| Aspect | Contract |
| :--- | :--- |
| 1:1 HRTF spatialization & listener pose | Positions each voice's `PannerNode` (`panningModel = "HRTF"`, `distanceModel = "inverse"`) at the exact `(x, y, z)` coordinates from `PeripheralWorldFrame.nodes`, updating live as workspace or session anchors move and tracking `setListenerPose({ position, forward, up })` (defaulting to ear level `(0, 1.35, 0)` facing `-Z`). |
| Workspace timbre registers (`TIMBRE_REGISTERS`) | Pairs `WORKSPACE_PALETTE` slots `0`–`7` 1:1 with consonant D-major add6/add9 frequencies (`146.83 Hz`–`440 Hz`, warm `sine`/`triangle` waveforms) so concurrent workspaces never clash; delegated `satellite` children (`work`/`fork`) sound an octave higher at reduced amplitude as light counterpoint. |
| Salience separation & anti-fatigue bounds | Idle state allocates zero oscillators (`0.0` output). Routine `activity` cues (`loop/started`, `stream/concluded`) pass through a `< 900 Hz` low-pass filter with per-session refractory cooldown (`1600 ms`) and a global active-transient cap (`6`). Open human gates (`gates > 0` level state) sustain a `0.25 Hz` breathing `sus4` dyad at the gated session's `(x, y, z)`—starting smoothly on `notifications/snapshot` or chiming softly on live `gate-opened`—and release immediately when `gates === 0`. `gate-settled` and `terminated` cues play consonant upward resolution (`accept` / `200`), soft park (`202`), muted release (`499` / `reject`), or a `< 220 Hz` fifth drop (`>= 400`). |
| User-gesture unlock & teardown | Lazily creates and resumes `AudioContext` on user gesture (`unlock()`), honors master `setGain(0..1)` and `setMuted(boolean)` / `toggleMuted()`, and stops all active nodes before `AudioContext.close()` on `dispose()`. |

## §xr-launch-shell OTM 2D launch shell and `xr/engine/` firewall

The `/xr/` document uses `on_the_money` (`the`, `on`, `$.reconcile`, and the 5-S
`@layer schema, scheme, structure, style, state;` green stylesheet substrate) for
the flat 2D ambient monitor shell while isolating WebXR/WebGL/Web Audio plumbing
inside `xr/engine/`:

- `<html data-app-name data-notifications-url data-callout-ms data-xr-version>` and `<body data-xr-posture data-connection data-visibility data-audio-muted data-gain data-gate-state>`
- `<canvas id="xr-peripheral-canvas">` passive visual field (`pointer-events: none`)
- Capability-revealed `[data-action="enter-xr"]` controls (`immersive-ar` first, falling back to `immersive-vr`, hidden in `2d` and `2d-insecure` postures via `@layer state` CSS)
- `[data-action="set-visibility"]` 3-state visibility selector (`on | passive | off`), `[data-action="toggle-audio"]` mute toggle, and `#xr-gain` range control persisted under namespace `plurnk-xr`
- Live Watch status counters (`workspace-count`, `active-count`, `gate-count`) and reconciled `#xr-gate-list` displaying canonical `<workspace>#<session>` addresses and summaries for open human review gates
- ESLint enforces the boundary mechanically: `xr/*.js` satisfies `on_the_money/eslint-config`, `otm-lint`, and `stylelint`, whereas `xr/engine/**/*.js` is forbidden from importing `on_the_money` or accessing `document`.

## §xr-package Lean optional package contract

To remain small and dependency-clean enough for default inclusion in
`@plurnk/plurnk-service` `optionalDependencies`:

- Runtime `dependencies` contain `@plurnk/plurnk-meta` only (zero third-party runtime packages).
- `peerDependencies` declare `@plurnk/plurnk-contracts` and `@plurnk/plurnk-modules`.
- Authoring, bundling, and verification tools (`on_the_money`, `esbuild`, `linkedom`, `stylelint`, `typescript`, `eslint`, `@plurnk/plurnk-spec-check`) stay exclusively in `devDependencies`.
- `package.json#exports` exposes `./module` (`types` + `default`) and `./package.json`, and `package.json#files` ships `.env.defaults`, `types/module.d.ts`, `src/*.js`, `dist/`, `README.md`, `ARCHITECTURE.md`, `SPEC.md`, and `LICENSE`.
