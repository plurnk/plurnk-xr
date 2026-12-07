# @plurnk/plurnk-xr

Optional WebXR and HRTF spatial-audio peripheral module for [`@plurnk/plurnk-service`](https://github.com/plurnk/plurnk-service), mounted at `/xr` (`npm install --omit=optional` omits it). Contract: [`SPEC.md`](SPEC.md). Boundaries: [`ARCHITECTURE.md`](ARCHITECTURE.md). Knobs: [`.env.defaults`](.env.defaults).

Primary engineering work—reading diffs, writing prompts, running terminals, and approving gates—stays in crisp native 2D foreground windows (`@plurnk/plurnk-web` at `/`, `plurnk` Term, Remote Desktop). `/xr/` opens as a minimalist 2D airlock (the Plurnk hamster in red/cyan 3D glasses with **Enter VR** and **Enter AR** buttons) that launches a 360° tethered bubble constellation and HRTF audio field around your floating 2D windows with zero `/acp` connections and zero third-party runtime dependencies.

## Immersive Modes & Controls

| Mode / Control | Behavior |
| :--- | :--- |
| **`Enter AR` (`immersive-ar`)** | Transparent passthrough peripheral orbs, `work`/`fork` child satellites, gradient tethers, Pop-Up `<workspace>#<session>` callout cards, and head-tracked HRTF audio behind floating 2D windows (Meta Quest Horizon OS Seamless Multitasking, Android XR). |
| **`Enter VR` (`immersive-vr`)** | Calm dark-horizon (`#050807`) peripheral constellation, Pop-Up `<workspace>#<session>` callout cards, and head-tracked HRTF audio (Apple Vision Pro, VR headsets). |
| **Controller Trigger + Thumbstick** | Grab a workspace hub to move its tethered session subtree and HRTF `PannerNode`s rigidly, or grab an individual session bubble (`tracked-pointer` controllers while `visibilityState === "visible"`). |
| **Controller `X`/`A` · `Y`/`B`** | `X`/`A` cycles constellation visibility (`on -> passive -> off`); `Y`/`B` toggles master audio mute. |

> **Headset Secure Context note:** Browser WebXR APIs (`navigator.xr`) require `https://` or `localhost`. When connecting a standalone headset to a workstation daemon over LAN, serve via TLS (e.g., Tailscale HTTPS or reverse proxy) or forward loopback (`adb reverse tcp:1066 tcp:1066`).

## Development

```sh
npm ci --no-audit --no-fund
npm run build        # compile production OTM + WebXR assets into dist/
npm test             # spec-check, tsc, eslint, otm-lint, stylelint, and unit/HTTP suite
npm run deps:drift   # verify manifest floors and lockfile match npm latest
```

To serve live `xr/` and `src/documents.js` edits directly from a running development daemon without manual builds or daemon restarts, preload `./scripts/dev-loader.mjs`:

```sh
node --conditions=plurnk-dev --import /path/to/plurnk-xr/scripts/dev-loader.mjs src/service.ts start
```

## License

Code: [MIT](LICENSE). Hamster artwork in `/xr/icons/plurnk-3d.svg` derives from Google Noto Emoji (Apache-2.0; see `/xr/icons/NOTO-NOTICE.txt` and `/xr/icons/APACHE-2.0.txt`).
