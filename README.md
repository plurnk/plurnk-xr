# @plurnk/plurnk-xr

Standalone optional Plurnk daemon module (`@plurnk/plurnk-xr`, mounted at `/xr`)
providing a passive WebXR and spatial-audio peripheral awareness surface over
public Plurnk daemon contracts.

Primary engineering work—reading diffs, writing prompts, running terminals, and
approving gates—stays in crisp native 2D foreground windows (`plurnk-web` at `/`,
`plurnk` Term, Remote Desktop). `/xr` runs behind and around those windows as a
calm, zero-input 360° auditory and visual periphery across concurrent Plurnk
workspaces, sessions, delegated `work`/`fork` children, and human review gates.

- **Architecture & salience model:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Contributor & agent field guide:** [`AGENTS.md`](AGENTS.md)
- **Canonical forge & issue tracker:** `https://repo.possumtech.com/plurnk/plurnk-xr`

## Platform Cascade

| Mode | Environment | Surface |
| :--- | :--- | :--- |
| **`immersive-ar`** | Meta Quest Browser (Horizon OS Seamless Multitasking), Android XR | Passthrough peripheral orbs, child-worker satellites, HRTF spatial audio, and self-dismissing `<workspace>#<session>` Pop-Up callouts behind floating 2D windows. |
| **`immersive-vr`** | Apple Vision Pro (visionOS Safari), VR headsets | Minimal dark-horizon peripheral field + HRTF spatial audio and callouts where web passthrough is unavailable. |
| **2D ambient** | Desktop & mobile browsers (no headset required) | Flat 2D ambient canvas + binaural Web Audio attention monitor. |

> **Headset Secure Context note:** Browser WebXR APIs (`navigator.xr`) require
> `https://` or `localhost`. When connecting a standalone headset to a workstation
> daemon over LAN, serve via TLS (e.g., Tailscale HTTPS or reverse proxy) or forward
> loopback (`adb reverse tcp:1066 tcp:1066`).

## License

[MIT](LICENSE).
