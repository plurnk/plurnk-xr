# plurnk-xr

An independently packaged optional Plurnk daemon module (`@plurnk/plurnk-xr`)
mounted at `/xr`. Consume only public Plurnk daemon contracts (`GET /notifications`
SSE and daemon credential authority); own no listener, daemon, database, or
agent lifecycle, and keep WebXR/WebGL dependencies isolated from `plurnk-web`.

Never commit credentials, tokens, downloaded vendor binaries, or generated
build artifacts.
