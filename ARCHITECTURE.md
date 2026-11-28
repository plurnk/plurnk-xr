# Architecture

`@plurnk/plurnk-xr` is an independently packaged optional Plurnk daemon module
mounted at `/xr`. Rather than rebuilding editors, terminals, or virtual monitors
inside WebGL—where browser shaders lose to OS-composited 2D windows on text
clarity, input ergonomics, latency, and thermals—`plurnk-xr` claims the 360°
visual and auditory periphery *around* foreground 2D windows (`plurnk-web`,
`plurnk` Term, Remote Desktop) as a **strictly passive supervisory attention
channel** across concurrent workspaces, sessions, delegated workers, and human
consent gates.

```mermaid
flowchart LR
    subgraph Daemon["@plurnk/plurnk-service (:1066)"]
        Core["Core VM & SQLite"]
        SSE["GET /notifications SSE"]
        ACP["/acp (ACP v2)"]
        WebMount["/ (@plurnk/plurnk-web)"]
        XrMount["/xr (@plurnk/plurnk-xr)"]
        Core --> SSE & ACP
    end

    subgraph Foreground["Interactive 2D Foreground (Native Text & Input)"]
        WebUI["plurnk-web · Termux · Remote Desktop"]
    end

    subgraph Periphery["Passive 360° Periphery (/xr — Zero XR Input Capture)"]
        Reducer["Notification State Reducer"]
        Audio["Web Audio HRTF Spatializer"]
        Visuals["immersive-ar · immersive-vr · 2D Canvas<br/>Orbs & <workspace>#<session> Pop-Up Callouts"]
        Reducer --> Audio & Visuals
    end

    ACP & WebMount <-->|"prompts · diffs · gate decisions"| WebUI
    XrMount -->|"static shell & dist/ assets"| Reducer
    SSE -->|"discrete state transitions"| Reducer
```

## One owner per fact

| Concern | Authority | `plurnk-xr` responsibility |
| :--- | :--- | :--- |
| Listener, `/xr` prefix routing, startup/shutdown | Plurnk host (`@plurnk/plurnk-modules`) | Claim `mounts: ["/xr"]`; reject new requests on `stop()` and settle admitted route work before `close()` returns. |
| Workspaces, sessions, loops, consent gates, journal | Daemon (`@plurnk/plurnk-service`) | Passively project discrete `DaemonNotification` transitions; own no daemon policy, database, or agent lifecycle. |
| Credential issuance, verification, sign-in posture | Daemon credential authority | Respect loopback, BFF cookie, and Bearer postures on `/xr` and `GET /notifications`; never mint credentials or weaken origin checks. |
| Interactive prompts, code review, gate resolution, links | Foreground 2D clients (`plurnk-web`, `plurnk` Term, IDEs) | Capture **zero XR controller/hand input** and open no links or prompts in v1; label callouts with `<workspace>#<session>` so the operator acts directly in their 2D window. |
| Spatial audio & peripheral rendering | Browser Web Audio API, WebXR, WebGL2, 2D Canvas | Synthesize procedural HRTF audio and lightweight translucent visuals locally with zero WebGL/XR dependency bleed into `@plurnk/plurnk-web`. |
| Asset compilation and packaging | Vite (build-time) and `dist/` asset inventory | Serve prebuilt local assets from a fixed manifest; ship no runtime bundler, CDN fetch, or committed build artifacts. |

## Core invariants

### 1. Passive periphery, zero XR input capture (v1)

Under headset multitasking (such as Meta Quest Horizon OS Seamless Multitasking),
the operator's hands, keyboard, and pointer belong to floating 2D windows in the
foreground. If a background WebXR session registers raycast targets, intercepts
pinch gestures, or navigates to URLs, it steals focus from active 2D work or
forces the browser out of its immersive session.

In v1, `/xr` is strictly a **read-only peripheral display and sonification
layer**:

- Immersive scenes register no interactive raycast hit targets, links, or prompt
  forms.
- Human-attention callouts prominently display the canonical Plurnk address
  (`<workspace>#<session>`) alongside a brief 1–2 line summary so switching to
  the right tab or terminal pane in 2D is effortless.
- Only the flat 2D launch surface exposes native HTML controls required by
  browser policies (`Enter AR` / `Enter VR`, `Enable Audio` user-gesture unlock,
  mute, and master gain).

### 2. Information-theoretic silence and salience separation

Continuous "generative music" across half a dozen active sessions becomes noise
fatigue within minutes. Audio and visual density must scale with **decision
salience**, not raw event volume:

| Signal (`GET /notifications`) | Spatial Audio (Web Audio + HRTF `PannerNode`) | Peripheral Visuals (`immersive-ar` / `immersive-vr` / 2D) |
| :--- | :--- | :--- |
| Idle daemon / settled workspaces | **True silence** (no idle drone spam) | Calm, low-opacity workspace/session anchors in peripheral space |
| `workspace/*`, `session/created`, `session/titled`, `session/policy` | Assigns deterministic 3D azimuth by workspace locus and harmonic voice | Translucent procedural orb placed at workspace/session azimuth |
| Child lineage (`work` / `fork` `parentSessionId`) | Subtle overtone coupled to parent session's azimuth | Small satellite orb orbiting parent; folds back in on completion/archive |
| Routine progress (`loop/started`, `log/entry`, `stream/concluded`) | Rate-bounded, near-threshold micro-texture so concurrent churn never chatters | Gentle breathing/ripple on the owning orb—**never toast spam** |
| **Human gate** (`loop/proposal` with `decision === "review"`, `loop/interaction`) | **Unresolved harmonic suspension** pulsing gently from that session's 3D direction | Warm amber shift + **Pop-Up Video callout** naming `<workspace>#<session>` and what awaits review |
| `loop/gate-settled` | Immediate harmonic resolution back into the quiet floor | Amber clears; gate callout dismisses immediately |
| `loop/terminated` & terminal reply excerpts | Consonant cadence (`200`), soft park (`202`), muted release (`499`), or low drop (`>= 400`) | Self-dismissing Pop-Up Video caption with `<workspace>#<session>` outcome or brief reply excerpt |

### 3. Progressive platform cascade and Secure Context boundary

One state store and Web Audio engine drive three rendering postures:

| Posture | Target environment | Behavior |
| :--- | :--- | :--- |
| `immersive-ar` | Meta Quest Browser (Horizon OS Seamless Multitasking), Android XR Chrome | Full-color passthrough background behind floating 2D work windows with world-anchored peripheral orbs and callouts. |
| `immersive-vr` | Apple Vision Pro (visionOS Safari), VR-only headsets | Minimal dark horizon peripheral field + full HRTF spatial audio when passthrough AR is unavailable. |
| `2D ambient` | Desktop/mobile browsers, or headset tab prior to entering XR | Flat 2D peripheral canvas + binaural Web Audio monitor tab usable without a headset. |

`navigator.xr` requires a browser **Secure Context** (`https://` or
`http://localhost` / `127.0.0.1`). When a headset connects to a workstation
daemon across a LAN or overlay network, plain `http://<lan-ip>:1066/xr` will not
expose WebXR; deployments over a network must terminate TLS (for example via
Tailscale HTTPS or a reverse proxy) or tunnel loopback (`adb reverse`). Over
insecure non-loopback HTTP, `/xr` degrades to the 2D surface and states why
WebXR is unavailable rather than failing silently.

## Configuration authority

Following Plurnk's platform configuration law, behavioral choices belong in
`.env.defaults` (`PLURNK_XR_*`), assembled into the daemon's environment floor
and read via `@plurnk/plurnk-meta` `Knob` with zero inline fallback literals.
Invalid settings isolate to `module.contained` so unrelated daemon surfaces keep
running. Protocol constants, harmonic ratios, and shader math remain code.

## Upstream seam coordination

- **Cold-start and `notifications/resync` hydration:** `GET /notifications`
  currently streams live transitions (plus bounded `Last-Event-ID` ring-buffer
  replay). How passive observers hydrate pre-existing workspaces, running loops,
  and already-open human gates on initial connect or `notifications/resync` is
  tracked upstream in
  `https://repo.possumtech.com/plurnk/plurnk-service/issues/1601`.
- **Bundled optional module registration:** `@plurnk/plurnk-service` composes
  first-party optional modules from an explicit table (`ServiceModules.ts`,
  `env-defaults.ts`, and `optionalDependencies`). Standalone testing composes
  `@plurnk/plurnk-xr` directly via `registerModule`; adding `@plurnk/plurnk-xr`
  to the default `plurnk-service` table follows once `./module` stabilizes.
