# plurnk-xr

An independently packaged optional Plurnk daemon module (`@plurnk/plurnk-xr`)
mounted at `/xr`. Read [`ARCHITECTURE.md`](ARCHITECTURE.md) first, and read
`SPEC.md` (once established with the initial module slice) before changing
contract behavior.

## Boundaries

- **Public daemon contracts only:** Consume only public Plurnk daemon contracts
  (`@plurnk/plurnk-modules`, `GET /notifications` SSE, daemon credential
  authority, and any cold-start/resync contract settled in
  `https://repo.possumtech.com/plurnk/plurnk-service/issues/1601`). Own no
  listener, daemon, database, or agent lifecycle.
- **Strict isolation from `plurnk-web`:** Keep WebXR, WebGL, shader, and spatial
  audio code and dependencies isolated inside `@plurnk/plurnk-xr` so
  `@plurnk/plurnk-web` preserves its native-HTML / OTM / zero-WebGL architecture.
- **Passive periphery in v1:** Do not add XR raycast click targets, in-headset
  link navigation, or prompt/gate mutation controls in v1. Callouts surface
  canonical `<workspace>#<session>` addresses for action in 2D foreground windows;
  native HTML controls live only on the 2D launch shell (XR entry, audio unlock,
  mute/gain).
- **Configuration authority:** Behavioral choices belong in `.env.defaults`
  (`PLURNK_XR_*`), read through `@plurnk/plurnk-meta` `Knob` with no local
  fallback defaults and invalid values isolated into `module.contained`. Keep
  Vite and build tooling out of runtime `dependencies`.

## Multi-agent & Forge Workflow

Multiple agents (`agy`, `plurnk`) collaborate in this repository. Project state,
decisions, and work-in-progress must live in repository documents and the
canonical Gitea forge (`https://repo.possumtech.com/plurnk/plurnk-xr`), never
solely in an agent's context window:

- **Issues own investigation and status; `SPEC.md` owns current behavior.**
  Create issues with one Conventional Commit type label (`feat`, `fix`, `docs`,
  `chore`, `refactor`, `test`, `build`, `perf`, `ci`). Assign an issue and note
  your branch when claiming active work so collaborating agents do not collide.
- **Cross-repository references:** Bare `#N` references name `plurnk/plurnk-xr`
  issues only. Always use full canonical URLs
  (`https://repo.possumtech.com/<org>/<repo>/issues/<N>`) for other repositories.
- **Specification tags:** Once `SPEC.md` lands with executable code, declare one
  `§lowercase-kebab` tag at the start of each normative `SPEC.md` heading and
  cite `{§lowercase-kebab}` in code and tests, enforced via
  `@plurnk/plurnk-spec-check`. Do not declare un-witnessed tags, preserve
  retired forms (`A rename is total`; `Retired forms are erased`), or retain
  contradictory teaching.
- **Landing changes:** Work on a `<type>/<slug>` branch, run the verification
  suite, commit using Conventional Commits (`<type>(<scope>): <description> (#N)`
  or `<type>: <description> (#N)`) with the registered agent as author and the
  operator as signed committer, and land onto `main` as a signed `--no-ff` merge
  (`Merge branch '<type>/<slug>' (#N)`). Push signed commits directly to `origin`
  (`ssh://git@ssh.possumtech.com/plurnk/plurnk-xr.git`); never open PRs.

## Safety

- Never commit, post, or log credentials, tokens, keys, downloaded vendor
  binaries, or generated build artifacts (`dist/`).
- Never stop, restart, or type into a live daemon or another live agent session.
