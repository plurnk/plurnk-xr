import assert from "node:assert/strict";
import { test } from "node:test";
import { SEMANTIC_PALETTE, WORKSPACE_PALETTE, workspacePaletteFor } from "../xr/engine/palette.js";
import { createPeripheralTopology, cylindricalToCartesian } from "../xr/engine/topology.js";
import { createWatchState, reduceWatchEnvelope } from "../xr/engine/watch-store.js";

test("{§xr-spatial-topology} OKLCH workspace palette maintains equal luminance and excludes semantic amber/crimson hues", () => {
    assert.equal(WORKSPACE_PALETTE.length, 8);
    for (const swatch of WORKSPACE_PALETTE) {
        assert.equal(swatch.lightness, 0.74);
        assert.equal(swatch.chroma, 0.155);
        assert.ok(
            swatch.hueDeg < 15 || swatch.hueDeg > 110,
            `${swatch.name} (${swatch.hueDeg}°) stays outside crimson/amber alert hues`,
        );
        for (const ch of swatch.rgb) {
            assert.ok(ch >= 0 && ch <= 1, "sRGB channel is gamut-clamped in [0, 1]");
        }
    }
    assert.equal(SEMANTIC_PALETTE.gate.hueDeg, 75);
    assert.equal(SEMANTIC_PALETTE.failed.hueDeg, 25);
    assert.equal(workspacePaletteFor(1).name, "teal");
    assert.equal(workspacePaletteFor(2).name, "azure");
});

test("{§xr-spatial-topology} peripheral wings keep +-28 deg front corridor clear, pin slots across churn, and move tethered subtrees rigidly", () => {
    // Verify -Z forward right-handed coordinate convention
    assert.deepEqual(cylindricalToCartesian(0, 1.35, 2), { x: 0, y: 1.35, z: -2 });

    let state = reduceWatchEnvelope(createWatchState(), {
        id: 1,
        event: "notifications/snapshot",
        timestamp: 1000,
        workspaceId: null,
        sessionId: null,
        data: {
            reason: "initial",
            epoch: "e1",
            latestId: 1,
            workspaces: [
                { id: 1, name: "hobby", projectRoot: "/hobby", projectLabel: "hobby" },
                { id: 2, name: "office", projectRoot: "/office", projectLabel: "office" },
            ],
            sessions: [
                // Untouched empty draft on hobby -> should stay hidden!
                {
                    workspaceId: 1,
                    id: 10,
                    name: "session1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "idle",
                    gates: 0,
                    reply: null,
                },
                // Active root + child satellite on office
                {
                    workspaceId: 2,
                    id: 20,
                    name: "session1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "running",
                    gates: 0,
                    opening: "Ship v1",
                    reply: null,
                },
                {
                    workspaceId: 2,
                    id: 21,
                    name: "worker-a",
                    parentSessionId: 20,
                    parentName: "session1",
                    parentOrigin: "model",
                    kind: "work",
                    lifecycle: "running",
                    gates: 0,
                    reply: null,
                },
            ],
            proposals: [],
            interactions: [],
            omitted: 0,
        },
    }).state;

    const topology = createPeripheralTopology({ calloutMs: 5000, initialVisibility: "on" });
    const frame1 = topology.project(state, 1000);

    const hobbyHub = frame1.nodes.find((n) => n.id === "workspace:1");
    const officeHub = frame1.nodes.find((n) => n.id === "workspace:2");
    const officeRoot = frame1.nodes.find((n) => n.id === "session:2:20");
    const officeSat = frame1.nodes.find((n) => n.id === "session:2:21");
    assert.ok(hobbyHub && officeHub && officeRoot && officeSat);
    assert.equal(frame1.nodes.find((n) => n.id === "session:1:10"), undefined, "untouched draft session is hidden");

    // Hobby takes left wing (< -28° => x < 0), Office takes right wing (> +28° => x > 0)
    assert.ok(Math.abs(hobbyHub.azimuthRad) >= (28 * Math.PI) / 180);
    assert.ok(Math.abs(officeHub.azimuthRad) >= (28 * Math.PI) / 180);
    assert.ok(hobbyHub.position.x < 0 && hobbyHub.position.z < 0);
    assert.ok(officeHub.position.x > 0 && officeHub.position.z < 0);
    assert.equal(officeRoot.tetherTo, "workspace:2");
    assert.equal(officeSat.tetherTo, "session:2:20");

    // Archiving workspace 1 must NOT rug-pull workspace 2's spatial slot!
    const officePosBefore = officeHub.position;
    state = reduceWatchEnvelope(state, {
        id: 2,
        event: "workspace/archived",
        timestamp: 1100,
        workspaceId: 1,
        sessionId: null,
        data: { id: 1, archivedAt: "2026-11-27T00:00:00Z" },
    }).state;
    const frameAfterArchive = topology.project(state, 1100);
    assert.deepEqual(
        frameAfterArchive.nodes.find((n) => n.id === "workspace:2")?.position,
        officePosBefore,
        "workspace 2 keeps its exact 3D position after workspace 1 archives",
    );

    // Moving workspace hub moves tethered root session AND child satellite rigidly
    const rootDeltaBefore = officeRoot.azimuthRad - officeHub.azimuthRad;
    const satDeltaBefore = officeSat.azimuthRad - officeRoot.azimuthRad;
    topology.setWorkspaceAnchor("office", { azimuthRad: -1.0, elevationM: 1.6, radiusM: 2.1 });
    const movedFrame = topology.project(state, 1200);
    const movedHub = movedFrame.nodes.find((n) => n.id === "workspace:2");
    const movedRoot = movedFrame.nodes.find((n) => n.id === "session:2:20");
    const movedSat = movedFrame.nodes.find((n) => n.id === "session:2:21");
    assert.ok(movedHub && movedRoot && movedSat);
    assert.ok(Math.abs((movedRoot.azimuthRad - movedHub.azimuthRad) - rootDeltaBefore) < 1e-9);
    assert.ok(Math.abs((movedSat.azimuthRad - movedRoot.azimuthRad) - satDeltaBefore) < 1e-9);

    // Layout export/import round-trips identically
    const exported = topology.exportLayout();
    const restored = createPeripheralTopology();
    restored.importLayout(exported);
    assert.deepEqual(
        restored.project(state, 1200).nodes.map((n) => n.position),
        movedFrame.nodes.map((n) => n.position),
    );
});

test("{§xr-spatial-topology} visibility modes (on | passive | off) and pinned-gate vs TTL-transient callout lifecycles", () => {
    let state = reduceWatchEnvelope(createWatchState(), {
        id: 1,
        event: "notifications/snapshot",
        timestamp: 1000,
        workspaceId: null,
        sessionId: null,
        data: {
            reason: "initial",
            epoch: "e1",
            latestId: 1,
            workspaces: [
                { id: 1, name: "quiet-ws", projectRoot: "/q", projectLabel: "q" },
                { id: 2, name: "gated-ws", projectRoot: "/g", projectLabel: "g" },
            ],
            sessions: [
                {
                    workspaceId: 1,
                    id: 10,
                    name: "done1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "completed",
                    gates: 0,
                    opening: "Summarize",
                    reply: null,
                },
                {
                    workspaceId: 2,
                    id: 20,
                    name: "parent1",
                    parentSessionId: null,
                    parentName: null,
                    parentOrigin: null,
                    kind: "root",
                    lifecycle: "completed",
                    gates: 0,
                    opening: "Parent",
                    reply: null,
                },
                {
                    workspaceId: 2,
                    id: 21,
                    name: "child-gated",
                    parentSessionId: 20,
                    parentName: "parent1",
                    parentOrigin: "model",
                    kind: "work",
                    lifecycle: "running",
                    gates: 1,
                    reply: null,
                },
            ],
            proposals: [{
                logEntryId: 501,
                sessionId: 21,
                session: "child-gated",
                loopId: 1,
                turnId: 1,
                coordinate: "1/1/1",
                op: "sh",
                target: { scheme: "sh", authority: null, pathname: null },
                body: "",
                attrs: {},
                owner: "client",
                disposition: { decision: "review" },
                subject: { type: "command", command: "rm -rf build", cwd: "/g" },
            }],
            interactions: [],
            omitted: 0,
        },
    }).state;

    const topology = createPeripheralTopology({ calloutMs: 3000, initialVisibility: "passive" });
    const passiveFrame = topology.project(state, 1000);
    // Quiet workspace fades to 0 in passive mode, while gated child AND its parent + hub stay at 1!
    assert.equal(passiveFrame.nodes.find((n) => n.id === "workspace:1")?.targetOpacity, 0);
    assert.equal(passiveFrame.nodes.find((n) => n.id === "session:1:10")?.targetOpacity, 0);
    assert.equal(passiveFrame.nodes.find((n) => n.id === "workspace:2")?.targetOpacity, 1);
    assert.equal(passiveFrame.nodes.find((n) => n.id === "session:2:20")?.targetOpacity, 1);
    assert.equal(passiveFrame.nodes.find((n) => n.id === "session:2:21")?.targetOpacity, 1);

    // Pinned gate callout never expires even 60s later
    const laterFrame = topology.project(state, 61_000);
    assert.equal(laterFrame.callouts.length, 1);
    assert.equal(laterFrame.callouts[0].pinned, true);
    assert.equal(laterFrame.callouts[0].address, "gated-ws#child-gated");

    // Enqueue a transient reply callout -> present before TTL, gone after TTL, while pinned gate remains
    const replyOut = reduceWatchEnvelope(state, {
        id: 2,
        event: "session/replied",
        timestamp: 62_000,
        workspaceId: 1,
        sessionId: 10,
        data: {
            sessionId: 10,
            loopId: 1,
            loopSeq: 1,
            reply: { id: 9, coordinate: "1/1/2", completion: 200, at: 62_000, excerpt: "All green", continued: false },
        },
    });
    state = replyOut.state;
    topology.ingestCues(replyOut.cues, 62_000);
    assert.equal(topology.project(state, 63_000).callouts.length, 2);
    assert.equal(topology.project(state, 66_000).callouts.length, 1, "transient reply expired at +3000ms");

    // Off mode hides visuals/callouts while retaining 3D coordinates for spatial audio
    topology.setVisibilityMode("off");
    const offFrame = topology.project(state, 66_000);
    assert.ok(offFrame.nodes.every((n) => n.targetOpacity === 0));
    assert.equal(offFrame.callouts.length, 0);
    assert.ok(offFrame.nodes.some((n) => n.position.z < 0));
});
