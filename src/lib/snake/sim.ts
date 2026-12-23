export type Seat = 1 | 2;

export type SnakeSnap = {
  seat: Seat;
  name: string;
  hue: number;
  x: number;
  y: number;
  heading: number;
  length: number;
  alive: boolean;
  trail: { x: number; y: number }[];
};

export type Snap = {
  requestId: number;
  round: number;
  phase: "countdown" | "play";
  startsAt: number;
  now: number;
  snakes: [SnakeSnap, SnakeSnap];
  food: { x: number; y: number }[];
  requestFrom: Seat | null;
};

export type ClientView = {
  appliedKey: string | null;
  shown: Snap | null;
  blend: { from: Snap; to: Snap; start: number; dur: number } | null;
};

export const ARENA_R = 430;
export const TURN = 3.15;

const NAMES: Record<Seat, string> = { 1: "You", 2: "Friend" };
const HUES: Record<Seat, number> = { 1: 42, 2: 168 };

export function roundKey(snap: Snap) {
  return `${snap.requestId}:${snap.round}`;
}

export function emptyClient(): ClientView {
  return { appliedKey: null, shown: null, blend: null };
}

/**
 * First snapshot of a round replaces the view. Later ones blend.
 * A recipient must not blend the shared arena out of a private world.
 */
export function ingest(client: ClientView, snap: Snap, now: number): "snap" | "blend" {
  const key = roundKey(snap);
  if (client.appliedKey !== key || !client.shown) {
    client.appliedKey = key;
    client.shown = cloneSnap(snap);
    client.blend = null;
    return "snap";
  }
  const from = pose(client, now) ?? client.shown;
  client.shown = from;
  client.blend = { from, to: cloneSnap(snap), start: now, dur: 100 };
  return "blend";
}

export function pose(client: ClientView, now: number): Snap | null {
  const blend = client.blend;
  if (!blend) return client.shown;
  const u = Math.min(1, (now - blend.start) / blend.dur);
  if (u >= 1) {
    client.shown = blend.to;
    client.blend = null;
    return client.shown;
  }
  const snakes = blend.to.snakes.map((to, i) => {
    const from = blend.from.snakes[i]!;
    return {
      ...to,
      x: from.x + (to.x - from.x) * u,
      y: from.y + (to.y - from.y) * u,
      heading: lerpAngle(from.heading, to.heading, u),
    };
  }) as [SnakeSnap, SnakeSnap];
  return { ...blend.to, snakes };
}

export type Input = { steer: number; boost: boolean };

type Live = SnakeSnap & { trailGap: number };

export type Match = {
  requestId: number;
  round: number;
  phase: "countdown" | "play";
  startsAt: number;
  now: number;
  snakes: [Live, Live];
  food: { x: number; y: number }[];
  requestFrom: Seat | null;
  rng: number;
};

export function createMatch(now: number): Match {
  const match: Match = {
    requestId: 1,
    round: 0,
    phase: "countdown",
    startsAt: now + 3000,
    now,
    snakes: [blank(1), blank(2)],
    food: [],
    requestFrom: null,
    rng: 7,
  };
  beginRound(match, now);
  return match;
}

export function snapshot(match: Match): Snap {
  return {
    requestId: match.requestId,
    round: match.round,
    phase: match.phase,
    startsAt: match.startsAt,
    now: match.now,
    snakes: match.snakes.map(publish) as [SnakeSnap, SnakeSnap],
    food: match.food.map((f) => ({ ...f })),
    requestFrom: match.requestFrom,
  };
}

export function sendRequest(match: Match, seat: Seat) {
  const snake = match.snakes[seat - 1]!;
  if (snake.alive || match.requestFrom) return false;
  match.requestFrom = seat;
  return true;
}

export function acceptRequest(match: Match, seat: Seat, now: number) {
  if (!match.requestFrom || match.requestFrom === seat) return false;
  match.requestFrom = null;
  beginRound(match, now);
  return true;
}

export function declineRequest(match: Match, seat: Seat) {
  if (!match.requestFrom || match.requestFrom === seat) return false;
  match.requestFrom = null;
  return true;
}

/** Drop a late packet from the previous round so the other phone cannot slide backward. */
export function acceptNewerSnap(client: ClientView, snap: Snap, now: number): "snap" | "blend" | "stale" {
  const shown = client.shown;
  if (
    shown &&
    (snap.requestId < shown.requestId ||
      (snap.requestId === shown.requestId && snap.round < shown.round))
  ) {
    return "stale";
  }
  return ingest(client, snap, now);
}

export function rename(match: Match, seat: Seat, name: string) {
  const snake = match.snakes[seat - 1];
  if (!snake) return;
  const trimmed = name.trim().slice(0, 16);
  snake.name = trimmed || (seat === 1 ? "You" : "Friend");
}

export function restartRound(match: Match, now: number) {
  beginRound(match, now);
}

export function step(match: Match, dt: number, a: Input, b: Input, now: number) {
  match.now = now;
  if (match.phase === "countdown") {
    if (now >= match.startsAt) match.phase = "play";
    return;
  }
  drive(match, match.snakes[0]!, a, dt);
  drive(match, match.snakes[1]!, b, dt);
  const [p, q] = match.snakes;
  collideHeads(p, q);
}

function beginRound(match: Match, now: number) {
  match.round += 1;
  match.phase = "countdown";
  match.startsAt = now + 3000;
  match.now = now;
  match.requestFrom = null;
  const spin = match.round * 1.3;
  place(match.snakes[0]!, Math.cos(spin) * 150, Math.sin(spin) * 150, spin + Math.PI);
  place(match.snakes[1]!, Math.cos(spin + Math.PI) * 150, Math.sin(spin + Math.PI) * 150, spin);
  match.food = [];
  for (let i = 0; i < 34; i++) match.food.push(randomFood(match));
}

function drive(match: Match, snake: Live, input: Input, dt: number) {
  if (!snake.alive) return;
  const steer = Math.max(-1, Math.min(1, input.steer));
  snake.heading += steer * TURN * dt;
  const boosting = input.boost && snake.length > 8;
  const speed = boosting ? 236 : 148;
  const fx = Math.sin(snake.heading);
  const fy = -Math.cos(snake.heading);
  const dist = speed * dt;
  snake.x += fx * dist;
  snake.y += fy * dist;
  if (boosting) snake.length = Math.max(8, snake.length - 5 * dt);
  snake.trailGap += dist;
  if (snake.trailGap > 7) {
    snake.trail.push({ x: snake.x, y: snake.y });
    snake.trailGap = 0;
    const keep = Math.ceil(snake.length);
    if (snake.trail.length > keep) snake.trail.splice(0, snake.trail.length - keep);
  }
  for (const bit of match.food) {
    const dx = bit.x - snake.x;
    const dy = bit.y - snake.y;
    if (dx * dx + dy * dy < 18 * 18) {
      snake.length += 5;
      const next = randomFood(match);
      bit.x = next.x;
      bit.y = next.y;
    }
  }
  if (snake.x * snake.x + snake.y * snake.y > (ARENA_R - 16) ** 2) {
    snake.alive = false;
    return;
  }
  const other = match.snakes[snake.seat === 1 ? 1 : 0]!;
  const skip = Math.max(0, other.trail.length - 3);
  for (let i = 0; i < skip; i++) {
    const p = other.trail[i]!;
    const dx = p.x - snake.x;
    const dy = p.y - snake.y;
    if (dx * dx + dy * dy < 13 * 13) {
      snake.alive = false;
      return;
    }
  }
}

function collideHeads(a: Live, b: Live) {
  if (!a.alive || !b.alive) return;
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  if (dx * dx + dy * dy > 20 * 20) return;
  if (a.length < b.length) a.alive = false;
  else if (b.length < a.length) b.alive = false;
  else {
    a.alive = false;
    b.alive = false;
  }
}

function place(snake: Live, x: number, y: number, heading: number) {
  snake.x = x;
  snake.y = y;
  snake.heading = heading;
  snake.length = 16;
  snake.alive = true;
  snake.trailGap = 0;
  snake.trail = [];
  const fx = Math.sin(heading);
  const fy = -Math.cos(heading);
  for (let i = 16; i >= 0; i--) {
    snake.trail.push({ x: x - fx * i * 7, y: y - fy * i * 7 });
  }
}

function blank(seat: Seat): Live {
  return {
    seat,
    name: NAMES[seat],
    hue: HUES[seat],
    x: 0,
    y: 0,
    heading: 0,
    length: 16,
    alive: true,
    trail: [],
    trailGap: 0,
  };
}

function publish(snake: Live): SnakeSnap {
  return {
    seat: snake.seat,
    name: snake.name,
    hue: snake.hue,
    x: snake.x,
    y: snake.y,
    heading: snake.heading,
    length: snake.length,
    alive: snake.alive,
    trail: snake.trail.map((p) => ({ ...p })),
  };
}

function randomFood(match: Match) {
  const ang = rand(match) * Math.PI * 2;
  const rad = Math.sqrt(rand(match)) * (ARENA_R - 50);
  return { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad };
}

function rand(match: Match) {
  match.rng = (match.rng * 16807) % 2147483647;
  return (match.rng & 2147483646) / 2147483647;
}

function cloneSnap(snap: Snap): Snap {
  return {
    ...snap,
    snakes: snap.snakes.map((s) => ({ ...s, trail: s.trail.map((p) => ({ ...p })) })) as [
      SnakeSnap,
      SnakeSnap,
    ],
    food: snap.food.map((f) => ({ ...f })),
  };
}

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** A is steer -1 and must turn a north-facing snake toward screen-left. */
export function velocityAfterTurn(steer: number, dt: number) {
  const heading = 0 + steer * TURN * dt;
  return { x: Math.sin(heading), y: -Math.cos(heading) };
}
