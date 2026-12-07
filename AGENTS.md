# plurnk-xr

An independently packaged optional Plurnk daemon module (`@plurnk/plurnk-xr`)
mounted at `/xr`. Read [`ARCHITECTURE.md`](ARCHITECTURE.md) first, [`SPEC.md`](SPEC.md)
before changing contract behavior, and `on_the_money`'s installed `README.md`
before editing the 2D airlock in `xr/`.

## Boundaries

- **Public daemon contracts only:** Consume only public Plurnk daemon contracts
  (`@plurnk/plurnk-modules`, the `GET /notifications` Watch Plane SSE stream,
  and daemon credential authority). Own no listener, daemon, database, `/acp`
  session control connection, or agent lifecycle.
- **Zero third-party runtime dependencies:** Keep `@plurnk/plurnk-meta` as the
  sole runtime `dependencies` entry so `@plurnk/plurnk-xr` stays featherweight
  for default inclusion in `@plurnk/plurnk-service` `optionalDependencies`.
  Keep WebXR, WebGL2, SDF shaders, controller input, and spatial audio isolated
  inside `@plurnk/plurnk-xr` with zero external 3D libraries (`three`, etc.),
  and bundle the frontend at build time via `otm-build` (`esbuild` in
  `devDependencies`).
- **OTM 2D airlock vs. pure-JS spatial engine firewall:** `xr/` (`index.html`,
  5-S `@layer schema, scheme, structure, style, state;` CSS, `app.js`,
  `auth.js`, `watch-client.js`) uses `on_the_money` (`the`, `on`,
  `on_the_money/live` `sse()`) strictly for the minimalist 2D airlock (3D-glasses
  Plurnk mascot + `[Enter VR]` `[Enter AR]`) and Watch SSE transport.
  `xr/engine/` holds pure DOM-free, OTM-free JavaScript (`palette.js`,
  `watch-records.js`, `watch-store.js`, `topology.js`, `posture.js`, `audio.js`,
  `constellation-math.js`, `xr-callouts.js`, `xr-input.js`, `xr-renderer.js`); never route
  structured session graphs or 72–120 Hz render/audio loops through DOM
  attributes or `MutationObserver`.
- **Non-mutating periphery:** Never open URLs, submit prompts, or mutate consent
  gates from XR. Spatial layout and local audio/visibility controls
  (`on | passive | off`, mute/gain) remain purely local observer state driven by
  physical `tracked-pointer` controllers (`!source.hand`, gated on
  `xrSession.visibilityState === "visible"`).
- **Configuration authority:** Behavioral choices belong in `.env.defaults`
  (`PLURNK_XR_*`), read through `@plurnk/plurnk-meta` `Knob` with no local
  fallback defaults and invalid values isolated into `module.contained`.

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
- **Specification tags:** Declare one `§lowercase-kebab` tag at the start of
  each normative `SPEC.md` heading and cite `{§lowercase-kebab}` in code and
  tests, enforced via `@plurnk/plurnk-spec-check`. Do not declare un-witnessed
  tags, preserve retired forms (`A rename is total`; `Retired forms are erased`),
  or retain contradictory teaching.
- **Landing changes:** Work on a `<type>/<slug>` branch, run `npm test`, commit
  using Conventional Commits (`<type>(<scope>): <description> (#N)` or
  `<type>: <description> (#N)`) with the registered agent as author and the
  operator as signed committer, and land onto `main` as a signed `--no-ff` merge
  (`Merge branch '<type>/<slug>' (#N)`). Push signed commits directly to `origin`
  (`ssh://git@ssh.possumtech.com/plurnk/plurnk-xr.git`); never open PRs.

## Safety

- Never commit, post, or log credentials, tokens, keys, downloaded vendor
  binaries, or generated build artifacts (`dist/`).
- Never stop, restart, or type into a live daemon or another live agent session.
