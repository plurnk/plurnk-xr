# Architecture

`@plurnk/plurnk-xr` is an independently packaged optional Plurnk daemon module
mounted at `/xr`. Rather than rebuilding editors, terminals, or virtual monitors
inside WebGL—where browser shaders lose to OS-composited 2D windows on text
clarity, input ergonomics, latency, and thermals—`plurnk-xr` claims the 360°
visual and auditory periphery *around* foreground 2D windows (`plurnk-web`,
`plurnk` Term, Remote Desktop) as a **synesthetic supervisory attention channel**
across concurrent workspaces, sessions, delegated workers, and human consent
gates.

```mermaid
flowchart LR
    subgraph Daemon["@plurnk/plurnk-service (:1066)"]
        Core["Core VM & SessionOverview"]
        SSE["GET /notifications Watch Plane SSE<br/>Snapshot ⊕ Deltas"]
        ACP["/acp (Control & Stream Plane)"]
        WebMount["/ (@plurnk/plurnk-web)"]
        XrMount["/xr (@plurnk/plurnk-xr)"]
        Core --> SSE & ACP
    end

    subgraph Foreground["Interactive 2D Foreground (Prompts · Diffs · Gate Decisions)"]
        WebUI["plurnk-web · Termux · Remote Desktop"]
    end

    subgraph Periphery["360° Peripheral Constellation (/xr)"]
        Shell["xr/ Minimalist OTM 2D Airlock, Auth & sse()<br/>3D-Glasses Mascot · [Enter VR] [Enter AR]"]
        Store["xr/engine/watch-store.js<br/>WatchState + SalienceCue[]"]
        Topo["xr/engine/topology.js + palette.js<br/>OKLCH Hues & Cylindrical (x, y, z)"]
        Audio["xr/engine/audio.js<br/>Web Audio HRTF PannerNode (x, y, z)"]
        Visuals["xr/engine/constellation-math.js + xr-callouts.js + xr-renderer.js<br/>Direct WebXR · WebGL2 Instanced SDF Orbs, Tethers & Callout Quads"]
        Input["xr/engine/xr-input.js<br/>tracked-pointer Grab + X/Y Quick Toggles"]
        Shell -->|"DaemonNotificationEnvelope"| Store
        Store -->|"level state + edge cues"| Topo
        Topo -->|"1:1 (x, y, z) + cues"| Audio & Visuals
        Input -->|"anchor/offset + visibility/mute"| Topo & Audio
    end

    ACP & WebMount <-->|"interactive control"| WebUI
    XrMount -->|"airlock HTML & dist/ assets"| Shell
    SSE -->|"notifications/snapshot + 19 deltas"| Shell
```

## One owner per fact

| Concern | Authority | `plurnk-xr` responsibility |
| :--- | :--- | :--- |
| Listener, `/xr` prefix routing, startup/shutdown | Plurnk host (`@plurnk/plurnk-modules`) | Claim `mounts: ["/xr"]`; reject new requests on `stop()` and settle admitted route work before `close()` returns. |
| Workspaces, sessions, loops, consent gates, Watch snapshots | Daemon (`@plurnk/plurnk-service`) | Replicate `GET /notifications` (`notifications/snapshot` + 19 discrete deltas) passively with zero `/acp` dependency; own no daemon policy, database, or agent lifecycle. |
| Credential issuance, verification, sign-in posture | Daemon credential authority | Respect loopback, BFF `HttpOnly` cookie, and same-origin OIDC Bearer (`plurnk_oidc_grant`) postures on `/xr` and `GET /notifications`; never mint credentials or host a second login flow. |
| Prompts, code review, gate decisions, URL navigation | Foreground 2D clients (`plurnk-web`, `plurnk` Term, IDEs) | Open no links and mutate no prompts or gates in XR; surface canonical `<workspace>#<session>` addresses so operators act directly in their 2D window. |
| 2D airlock, capability posture & SSE transport | `on_the_money` (`xr/`, 5-S CSS, `on_the_money/live` `sse()`) | Centered 3D-glasses Plurnk mascot, independent `[Enter VR]` / `[Enter AR]` launch buttons, preference persistence, and authenticated SSE intake. |
| Synesthetic constellation, audio, shaders & controller input | `xr/engine/` (`palette.js`, `watch-store.js`, `topology.js`, `audio.js`, `constellation-math.js`, `xr-callouts.js`, `xr-input.js`, `xr-renderer.js`) | Pure DOM-free, OTM-free JS computing one shared `(x, y, z)` + OKLCH + timbre model consumed identically by HRTF `PannerNode`s, instanced WebGL2 SDF shaders, and `OffscreenCanvas` world-space callout quads. |
| Asset compilation and packaging | `otm-build` (`esbuild`) and `dist/` asset inventory | Bundle local OTM + engine modules into pre-compressed `dist/` assets with `@plurnk/plurnk-meta` as the sole runtime npm dependency. |

## Core invariants

### 1. Strict `xr/` (OTM Airlock) vs. `xr/engine/` (Spatial/Audio) firewall

`on_the_money` owns the minimalist 2D airlock page (`/xr/`), capability gating,
and SSE transport (`on_the_money/live`), whereas inside an active `immersive-ar`
or `immersive-vr` session the DOM is invisible and stereo rendering runs at
72–120 Hz on an `XRWebGLLayer` framebuffer:

- **`xr/` (`index.html`, `styles/*.css`, `app.js`, `auth.js`, `watch-client.js`):** Pure OTM (5-S `@layer schema, scheme, structure, style, state;`, `the`, `on`, `sse`, `otm-lint`, `stylelint`). `/xr/` renders no 2D constellation canvas or dashboard clutter—only the 3D-glasses Plurnk hamster, `[Enter VR]` / `[Enter AR]` buttons, and a quiet single-line diagnostic when needed.
- **`xr/engine/`:** Pure JavaScript over Web Audio API, WebXR, WebGL2, and `OffscreenCanvas` (zero `three` or third-party 3D libraries). ESLint forbids importing `on_the_money` or accessing `document` inside `xr/engine/`; structured graph state and frame/audio loops never pass through DOM attributes or `MutationObserver`.

### 2. Synesthetic spatial binding (`Orb (x, y, z) === PannerNode (x, y, z)`)

Human HRTF localization binds sharply to remembered peripheral slots once a
synchronous visual transient and spatialized sound share one 3D world coordinate:

- **Clear `±28°` front foveal corridor:** Default workspace anchors occupy slot-pinned left and right peripheral wings (`[-115°, -28°]` and `[+28°, +115°]` in right-handed `local-floor` `-Z`-forward coordinates) so floating 2D work windows dead ahead stay unobstructed and workspaces never jump ears as siblings come and go.
- **Parent-relative cylindrical constellation:** Each workspace hub sits at $(\theta_w, y_w, r_w)$; tethered root session bubbles and `work`/`fork` child satellites store local $(\Delta\theta, \Delta y, \Delta r)$ offsets so moving a workspace hub moves its entire session subtree and HRTF `PannerNode`s rigidly, while individual session bubbles can also be offset independently.
- **Equal-luminance OKLCH identity ring:** Workspaces receive deterministic hues from an equal-luminance OKLCH cool/mid ring (Teal, Azure, Emerald, Violet, Cyan, Magenta, Mint, Indigo) paired 1:1 with consonant D-major add6/add9 timbre registers (`146.83 Hz`–`440 Hz`). **Amber (`~75°` OKLCH)** and **Crimson (`~25°` OKLCH)** are strictly excluded from workspace colors and reserved for open human review gates and `>= 400` loop failures.
- **Visibility postures (`on | passive | off`):** Operators can keep constellations continuously visible at calm ambient opacity (`on`), fade idle bubbles out completely until activity or a gate occurs (`passive`), or run pure spatial audio with visuals off (`off`).
- **Physical `tracked-pointer` controller manipulation:** `xr-input.js` enables Trigger grab-and-drag (with thumbstick vertical depth adjustment), `X`/`A` (`buttons[4]`) visibility cycling (`on | passive | off`), and `Y`/`B` (`buttons[5]`) audio mute toggling—strictly gated on `xrSession.visibilityState === "visible"`, `targetRayMode === "tracked-pointer"`, and `!source.hand` so backgrounded Seamless Multitasking focus and bare hand gestures never misfire.

### 3. Level state vs. edge salience over the Watch Plane

`GET /notifications` streams `notifications/snapshot` followed by 19 compact
`DAEMON_NOTIFICATION_EVENTS`:

| Watch Plane Frame | Level State (`WatchState`) | Edge Cue (`SalienceCue`) & Peripheral Consequence |
| :--- | :--- | :--- |
| `notifications/snapshot` | Hydrates non-archived workspaces, active/recent sessions, and open `proposals` / `interactions` | **Zero edge cues** (historical completions never chime on connect; already-open gates immediately sustain amber SDF halo + `sus4` harmonic suspension + pinned callout state) |
| `workspace/*`, `session/{created,archived,deleted,titled,policy}` | Updates workspace hubs, tethered session bubbles, and `work`/`fork` child satellites | Quiet exponentially smoothed materialization/fold-in ($\tau = 180\text{ ms}$) at the workspace's `(x, y, z)` |
| `loop/started`, `stream/concluded` | Marks session `running` (materializing woken `data.session` snapshots in place) | `activity` cue: rate-bounded `< 900 Hz` micro-pluck + synchronous chromatic ripple on the session bubble |
| `loop/proposal` (`decision === "review"`), `loop/interaction` | Adds open gate to session (`gates > 0`) | `gate-opened` cue + breathing `75°` Amber SDF halo + `0.25 Hz` `sus4` harmonic suspension + pinned `<workspace>#<session>` callout entry |
| `loop/gate-settled` | Removes settled gate from session | `gate-settled` cue: immediate consonant harmonic resolution; amber gate halo releases |
| `session/replied` | Updates session's latest `reply` (`completion`, `excerpt`) | `replied` cue: records `<workspace>#<session>` reply excerpt callout |
| `loop/parked`, `loop/terminated`, `notice/event` | Updates session `lifecycle` (`parked`, `completed`, `cancelled`, `failed`) and clears stale gates | `terminated` / `notice` cue: consonant cadence (`200`), soft park (`202`), muted release (`499`), or `25°` Crimson flash + `< 220 Hz` fifth drop (`>= 400`) |

### 4. Immersive postures and Secure Context airlock

| Mode | Target environment | Behavior |
| :--- | :--- | :--- |
| `immersive-ar` | Meta Quest Browser (Horizon OS Seamless Multitasking), Android XR Chrome | Transparent passthrough (`rgba(0, 0, 0, 0)`) behind floating 2D work windows with world-anchored peripheral constellations and HRTF audio. |
| `immersive-vr` | Apple Vision Pro (visionOS Safari), Meta Quest VR, standalone VR headsets | Minimal dark horizon (`#050807`) peripheral constellation + full head-tracked HRTF spatial audio. |
| 2D airlock (`2d` / `2d-insecure`) | Browser tab prior to entering XR | Minimalist airlock featuring the 3D-glasses Plurnk hamster, capability-gated `[Enter VR]` / `[Enter AR]` buttons, and HTTPS / sign-in guidance when required. |

`navigator.xr` requires a browser **Secure Context** (`https://` or
`http://localhost` / `127.0.0.1`). Over insecure non-loopback HTTP, `/xr/`
disables the XR entry buttons and surfaces a concise TLS / `localhost` note.

## Configuration authority

Behavioral choices live in `.env.defaults` (`PLURNK_XR_*`), assembled into the
daemon's environment floor and read via `@plurnk/plurnk-meta` `Knob` with zero
inline fallback literals. Invalid settings isolate to `module.contained` so
unrelated daemon surfaces keep running.
