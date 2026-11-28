# @plurnk/plurnk-xr

Standalone optional Plurnk daemon module (`@plurnk/plurnk-xr`, mounted at `/xr`)
providing a synesthetic WebXR and HRTF spatial-audio peripheral awareness layer
over public Plurnk daemon contracts.

Primary engineering work—reading diffs, writing prompts, running terminals, and
approving gates—stays in crisp native 2D foreground windows (`plurnk-web` at `/`,
`plurnk` Term, Remote Desktop). `/xr/` opens as a minimalist 2D airlock (the
Plurnk hamster in red/cyan 3D glasses with `[Enter VR]` and `[Enter AR]` buttons)
that launches a 360° tethered bubble constellation and HRTF audio field around
your floating 2D windows.

- **Architecture & psychosensory model:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Normative module specification:** [`SPEC.md`](SPEC.md)
- **Contributor & agent field guide:** [`AGENTS.md`](AGENTS.md)
- **Canonical forge & issue tracker:** `https://repo.possumtech.com/plurnk/plurnk-xr`

## Immersive Modes & Controls

| Mode / Control | Behavior |
| :--- | :--- |
| **`Enter AR` (`immersive-ar`)** | Transparent passthrough peripheral orbs, `work`/`fork` child satellites, gradient tethers, and head-tracked HRTF audio behind floating 2D windows (Meta Quest Horizon OS Seamless Multitasking, Android XR). |
| **`Enter VR` (`immersive-vr`)** | Calm dark-horizon (`#050807`) peripheral constellation + head-tracked HRTF audio (Apple Vision Pro, VR headsets). |
| **Controller Trigger + Thumbstick** | Grab a workspace hub to move its tethered session subtree and HRTF `PannerNode`s rigidly, or grab an individual session bubble (`tracked-pointer` controllers while `visibilityState === "visible"`). |
| **Controller `X`/`A` · `Y`/`B`** | `X`/`A` cycles constellation visibility (`on -> passive -> off`); `Y`/`B` toggles master audio mute. |

> **Headset Secure Context note:** Browser WebXR APIs (`navigator.xr`) require
> `https://` or `localhost`. When connecting a standalone headset to a workstation
> daemon over LAN, serve via TLS (e.g., Tailscale HTTPS or reverse proxy) or forward
> loopback (`adb reverse tcp:1066 tcp:1066`).

## License

[MIT](LICENSE). Plurnk hamster mascot artwork in `/xr/icons/plurnk-3d.svg` is
derived from Google Noto Emoji under [Apache-2.0](xr/icons/APACHE-2.0.txt) (see
[`NOTO-NOTICE.txt`](xr/icons/NOTO-NOTICE.txt)).
