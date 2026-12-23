import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptNewerSnap,
  acceptRequest,
  createMatch,
  emptyClient,
  ingest,
  pose,
  sendRequest,
  snapshot,
  step,
  velocityAfterTurn,
  type Snap,
} from "./sim.ts";

function moved(round: number, x: number): Snap {
  const snap = snapshot(createMatch(0));
  snap.round = round;
  snap.snakes[0] = { ...snap.snakes[0], x, y: 10, alive: true };
  return snap;
}

test("the first snapshot of a round replaces a private world instead of sliding", () => {
  const client = emptyClient();
  const stale = moved(1, 800);
  ingest(client, stale, 0);
  const next = moved(2, 40);
  assert.equal(ingest(client, next, 16), "snap");
  assert.equal(pose(client, 16)?.snakes[0].x, 40);
});

test("later snapshots in the same round blend", () => {
  const client = emptyClient();
  ingest(client, moved(1, 0), 0);
  assert.equal(ingest(client, moved(1, 100), 0), "blend");
  const mid = pose(client, 50);
  assert.ok(mid);
  assert.ok(mid.snakes[0].x > 40 && mid.snakes[0].x < 60);
});

test("accepting a request starts a fresh round both clients can snap onto", () => {
  const match = createMatch(0);
  match.phase = "play";
  match.snakes[1].alive = false;
  assert.equal(sendRequest(match, 2), true);
  assert.equal(acceptRequest(match, 1, 5_000), true);
  const snap = snapshot(match);
  const recipient = emptyClient();
  const leftover = moved(1, 900);
  ingest(recipient, leftover, 0);
  assert.equal(ingest(recipient, snap, 5_000), "snap");
  assert.equal(pose(recipient, 5_000)?.round, snap.round);
  assert.equal(pose(recipient, 5_000)?.snakes[0].x, snap.snakes[0].x);
  assert.equal(pose(recipient, 5_000)?.phase, "countdown");
});

test("A turns a north-facing snake to screen left", () => {
  const left = velocityAfterTurn(-1, 0.1);
  const right = velocityAfterTurn(1, 0.1);
  assert.ok(left.x < 0);
  assert.ok(right.x > 0);
  assert.ok(left.y < 0 && right.y < 0);
});

test("a late packet from the old round does not pull the other phone backward", () => {
  const client = emptyClient();
  const fresh = moved(2, 40);
  ingest(client, fresh, 0);
  assert.equal(acceptNewerSnap(client, moved(1, 800), 30), "stale");
  assert.equal(pose(client, 30)?.snakes[0].x, 40);
  assert.equal(pose(client, 30)?.round, 2);
});

test("the arena does not move a snake during countdown", () => {
  const match = createMatch(0);
  const x = match.snakes[0].x;
  step(match, 0.5, { steer: 1, boost: false }, { steer: -1, boost: false }, 100);
  assert.equal(match.phase, "countdown");
  assert.equal(match.snakes[0].x, x);
});
