import assert from "node:assert/strict";
import { test } from "node:test";
import {
    createWatchState,
    hydrateWatchState,
    projectActiveOverview,
    reduceWatchEnvelope,
} from "../xr/engine/watch-store.js";

test("{§xr-watch-plane} snapshot hydrates level state silently while live deltas emit salience cues and preserve Snapshot + Deltas homomorphism", () => {
    let state = createWatchState();

    // 1. Cold-start snapshot with 1 completed session and 1 gated session: zero edge cues!
    const snap = reduceWatchEnvelope(state, {
        id: 5,
        event: "notifications/snapshot",
        timestamp: 1000,
        workspaceId: null,
        sessionId: null,
        data: {
            reason: "initial",
            epoch: "epoch-a",
            latestId: 5,
            workspaces: [
                { id: 1, name: "hobby", projectRoot: "/hobby", projectLabel: "hobby" },
            ],
            sessions: [
                {
                    workspaceId: 1,
                    id: 10,
                    name: "session1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "completed",
                    gates: 0,
                    reply: { id: 50, coordinate: "1/1/2", completion: 200, at: 900, excerpt: "Old reply", continued: false },
                },
                {
                    workspaceId: 1,
                    id: 11,
                    name: "session2",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "running",
                    gates: 1,
                    reply: null,
                },
            ],
            proposals: [
                {
                    logEntryId: 77,
                    sessionId: 11,
                    session: "session2",
                    loopId: 2,
                    turnId: 1,
                    coordinate: "1/1/1",
                    op: "edit",
                    target: { scheme: "file", authority: "", pathname: "/hobby/main.js" },
                    body: "",
                    attrs: {},
                    owner: "client",
                    disposition: { decision: "review" },
                    subject: { type: "tool_call", kind: "edit", title: "Edit main.js" },
                },
            ],
            interactions: [],
            omitted: 0,
        },
    });
    state = snap.state;
    assert.equal(snap.changed, true);
    assert.deepEqual(snap.cues, [], "notifications/snapshot must never fire historical chimes or toasts");
    assert.equal(state.gates.size, 1);
    assert.equal(state.gates.get("proposal:1:77")?.address, "hobby#session2");
    assert.equal(state.gates.get("proposal:1:77")?.summary, "Edit main.js");

    // 2. Rename workspace -> updates both session.workspaceName and open gate address
    const renamed = reduceWatchEnvelope(state, {
        id: 6,
        event: "workspace/renamed",
        timestamp: 1100,
        workspaceId: 1,
        sessionId: null,
        data: { id: 1, name: "hobby-next" },
    });
    state = renamed.state;
    assert.equal(state.gates.get("proposal:1:77")?.address, "hobby-next#session2");

    // 3. Settle proposal gate -> emits gate-settled cue and clears gate
    const settled = reduceWatchEnvelope(state, {
        id: 7,
        event: "loop/gate-settled",
        timestamp: 1200,
        workspaceId: 1,
        sessionId: 11,
        data: {
            kind: "proposal",
            sessionId: 11,
            loopId: 2,
            logEntryId: 77,
            decision: "accept",
            outcome: "applied",
        },
    });
    state = settled.state;
    assert.equal(state.gates.size, 0);
    assert.equal(state.sessions.get("1:11")?.gates, 0);
    assert.equal(settled.cues.length, 1);
    assert.equal(settled.cues[0].kind, "gate-settled");

    // 4. Spawn child `work` session -> loop/started -> interaction gate -> reply -> terminated
    state = reduceWatchEnvelope(state, {
        id: 8,
        event: "session/created",
        timestamp: 1300,
        workspaceId: 1,
        sessionId: 12,
        data: {
            id: 12,
            workspaceId: 1,
            workspaceName: "hobby-next",
            projectRoot: "/hobby",
            projectLabel: "hobby",
            name: "worker1",
            parentSessionId: 11,
            origin: "model",
            kind: "work",
            lifecycle: "queued",
        },
    }).state;
    assert.equal(state.sessions.get("1:12")?.parentName, "session2");

    const started = reduceWatchEnvelope(state, {
        id: 9,
        event: "loop/started",
        timestamp: 1400,
        workspaceId: 1,
        sessionId: 12,
        data: { sessionId: 12, loopId: 3, loopSeq: 1, opening: "Audit shaders" },
    });
    state = started.state;
    assert.equal(started.cues[0]?.kind, "activity");
    assert.equal(state.sessions.get("1:12")?.opening, "Audit shaders");

    const interaction = reduceWatchEnvelope(state, {
        id: 10,
        event: "loop/interaction",
        timestamp: 1500,
        workspaceId: 1,
        sessionId: 12,
        data: {
            interactionId: 301,
            sessionId: 12,
            loopId: 3,
            turnId: 1,
            recipient: "client",
            request: { toolName: "ask_operator", mode: "form", message: "Pick target headset", requestedSchema: {} },
        },
    });
    state = interaction.state;
    assert.equal(interaction.cues[0]?.kind, "gate-opened");
    assert.equal(state.gates.get("interaction:1:301")?.summary, "ask_operator: Pick target headset");

    const replied = reduceWatchEnvelope(state, {
        id: 11,
        event: "session/replied",
        timestamp: 1600,
        workspaceId: 1,
        sessionId: 12,
        data: {
            sessionId: 12,
            loopId: 3,
            loopSeq: 1,
            reply: { id: 88, coordinate: "1/2/1", completion: 200, at: 1600, excerpt: "Shaders verified clean", continued: false },
        },
    });
    state = replied.state;
    assert.equal(replied.cues[0]?.kind, "replied");

    const terminated = reduceWatchEnvelope(state, {
        id: 12,
        event: "loop/terminated",
        timestamp: 1700,
        workspaceId: 1,
        sessionId: 12,
        data: {
            sessionId: 12,
            loopId: 3,
            loopSeq: 1,
            result: { status: 200 },
            hitMaxTurns: false,
            turnIds: [1],
            attributions: [],
            terminatedAt: 1700,
            usage: { accounting: {}, curationWeight: null, curationBudget: null, contextTokens: null, contextCapacity: null, meta: {} },
        },
    });
    state = terminated.state;
    assert.equal(terminated.cues[0]?.kind, "terminated");
    assert.equal(state.gates.size, 0, "loop/terminated clears remaining session gates");

    // Compare incremental Snapshot + Deltas state against a fresh snapshot of the same end state
    const fresh = hydrateWatchState({
        epoch: "epoch-a",
        latestId: 12,
        workspaces: [{ id: 1, name: "hobby-next", projectRoot: "/hobby", projectLabel: "hobby" }],
        sessions: [
            {
                workspaceId: 1,
                id: 12,
                name: "worker1",
                parentSessionId: 11,
                parentName: "session2",
                parentOrigin: "model",
                kind: "work",
                lifecycle: "completed",
                gates: 0,
                opening: "Audit shaders",
                reply: { id: 88, coordinate: "1/2/1", completion: 200, at: 1600, excerpt: "Shaders verified clean", continued: false },
            },
            {
                workspaceId: 1,
                id: 10,
                name: "session1",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "completed",
                gates: 0,
                reply: { id: 50, coordinate: "1/1/2", completion: 200, at: 900, excerpt: "Old reply", continued: false },
            },
            {
                workspaceId: 1,
                id: 11,
                name: "session2",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "running",
                gates: 0,
                reply: null,
            },
        ],
        proposals: [],
        interactions: [],
        omitted: 0,
    });
    assert.deepEqual(projectActiveOverview(state), projectActiveOverview(fresh));
});

test("{§xr-watch-plane} projectActiveOverview retains active unreplied sessions past limit and flags resyncRequired on omitted session deltas", () => {
    const hydrated = hydrateWatchState({
        epoch: "e2",
        latestId: 20,
        workspaces: [{ id: 1, name: "office", projectRoot: "/office", projectLabel: "office" }],
        sessions: [
            {
                workspaceId: 1,
                id: 1,
                name: "old-replied",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "completed",
                gates: 0,
                reply: { id: 500, coordinate: "1/1/1", completion: 200, at: 1000, excerpt: "done", continued: false },
            },
            {
                workspaceId: 1,
                id: 2,
                name: "fresh-running",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "running",
                gates: 0,
                reply: null,
            },
        ],
        proposals: [],
        interactions: [],
        omitted: 3,
    });

    const projected = projectActiveOverview(hydrated, { limit: 1 });
    assert.deepEqual(
        projected.sessions.map((s) => s.name),
        ["old-replied", "fresh-running"],
        "running unreplied session is retained even when limit=1",
    );

    const wokenUnknown = reduceWatchEnvelope(hydrated, {
        id: 21,
        event: "loop/started",
        timestamp: 2000,
        workspaceId: 1,
        sessionId: 999,
        data: { sessionId: 999, loopId: 9, loopSeq: 1 },
    });
    assert.equal(wokenUnknown.resyncRequired, true);

    const wokenMaterialized = reduceWatchEnvelope(hydrated, {
        id: 22,
        event: "loop/started",
        timestamp: 2100,
        workspaceId: 1,
        sessionId: 999,
        data: {
            sessionId: 999,
            loopId: 9,
            loopSeq: 1,
            opening: "Resume omitted session",
            session: {
                workspaceId: 1,
                id: 999,
                name: "woken-historical",
                parentSessionId: null,
                parentName: null,
                parentOrigin: null,
                kind: "root",
                lifecycle: "running",
                gates: 0,
                reply: { id: 10, coordinate: "1/1/1", completion: 200, at: 500, excerpt: "earlier", continued: false },
            },
        },
    });
    assert.equal(wokenMaterialized.resyncRequired, false);
    assert.equal(wokenMaterialized.changed, true);
    assert.equal(wokenMaterialized.state.omitted, 2);
    assert.equal(wokenMaterialized.state.sessions.get("1:999")?.name, "woken-historical");
    assert.equal(wokenMaterialized.cues[0]?.address, "office#woken-historical");

    // Open a gate on workspace 1 and verify workspace/deleted purges workspace, sessions, and pinned gates
    const withGate = reduceWatchEnvelope(wokenMaterialized.state, {
        id: 23,
        event: "loop/interaction",
        timestamp: 2200,
        workspaceId: 1,
        sessionId: 999,
        data: {
            interactionId: 77,
            sessionId: 999,
            request: { toolName: "ask", message: "Approve?" },
        },
    });
    assert.equal(withGate.state.gates.size, 1);

    const deletedWs = reduceWatchEnvelope(withGate.state, {
        id: 24,
        event: "workspace/deleted",
        timestamp: 2300,
        workspaceId: 1,
        sessionId: null,
        data: { id: 1 },
    });
    assert.equal(deletedWs.changed, true);
    assert.equal(deletedWs.state.workspaces.has(1), false);
    assert.equal(deletedWs.state.sessions.size, 0);
    assert.equal(deletedWs.state.gates.size, 0);
});
