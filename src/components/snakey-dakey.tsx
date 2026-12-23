import { useEffect, useRef, useState, type ReactNode } from "react";
import { useP2PRoom } from "@/lib/multiplayer";
import {
  ARENA_R,
  acceptNewerSnap,
  acceptRequest,
  createMatch,
  declineRequest,
  emptyClient,
  pose,
  rename,
  restartRound,
  sendRequest,
  snapshot,
  step,
  type ClientView,
  type Input,
  type Match,
  type Seat,
  type Snap,
} from "@/lib/snake/sim";

type Role = "host" | "guest";
type Stick = { x: number; y: number; on: boolean };
type Desk = { room: string; role: Role; name: string };

const IDLE: Input = { steer: 0, boost: false };

export function SnakeyDakey({ initialJoin = "" }: { initialJoin?: string }) {
  const [desk, setDesk] = useState<Desk | null>(null);
  if (!desk) return <Lobby initialJoin={initialJoin} onEnter={setDesk} />;
  return (
    <MatchScreen
      key={`${desk.room}:${desk.role}:${desk.name}`}
      room={desk.room}
      role={desk.role}
      name={desk.name}
      onLeave={() => setDesk(null)}
    />
  );
}

function Lobby({ initialJoin, onEnter }: { initialJoin: string; onEnter: (desk: Desk) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState(initialJoin);
  const [error, setError] = useState("");
  const cleaned = name.trim().slice(0, 16);
  const joinCode = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
  const invited = initialJoin.length === 4;

  return (
    <main className="mx-auto flex h-dvh w-full max-w-md flex-col justify-center px-5">
      <p className="text-[0.7rem] font-medium tracking-[0.18em] text-primary uppercase">Two phones</p>
      <h1 className="mt-1 font-display text-5xl leading-none">Snakey Dakey</h1>
      <p className="mt-3 text-sm text-muted">
        {invited
          ? "This phone is joining their match. Put your name in, then tap Join."
          : "You play on this phone. Your friend plays on theirs. One of you makes the match and sends the code."}
      </p>
      <label className="mt-6 text-xs font-medium text-muted" htmlFor="snake-name">
        Your name
      </label>
      <input
        id="snake-name"
        value={name}
        maxLength={16}
        placeholder="Your name"
        onChange={(e) => setName(e.target.value)}
        className="mt-2 h-12 rounded-xl border border-border bg-surface px-3 text-fg outline-none"
      />
      <button
        type="button"
        disabled={!cleaned}
        onClick={() => onEnter({ room: makeCode(), role: "host", name: cleaned })}
        className="mt-4 h-12 rounded-xl bg-primary text-sm font-medium text-primary-fg disabled:opacity-40"
      >
        Make a match
      </button>
      <label className="mt-6 text-xs font-medium text-muted" htmlFor="snake-code">
        Code from their phone
      </label>
      <input
        id="snake-code"
        value={code}
        maxLength={4}
        placeholder="ABCD"
        autoCapitalize="characters"
        onChange={(e) => {
          setCode(e.target.value);
          setError("");
        }}
        className="mt-2 h-12 rounded-xl border border-border bg-surface px-3 font-display text-2xl tracking-[0.3em] text-fg uppercase outline-none"
      />
      {error && <p className="mt-2 text-sm text-primary">{error}</p>}
      <button
        type="button"
        disabled={!cleaned || joinCode.length < 4}
        onClick={() => {
          if (joinCode.length < 4) {
            setError("Enter the four-letter code from the other phone.");
            return;
          }
          onEnter({ room: joinCode, role: "guest", name: cleaned });
        }}
        className="mt-3 h-12 rounded-xl border border-border text-sm font-medium disabled:opacity-40"
      >
        Join their match
      </button>
    </main>
  );
}

function MatchScreen({ room, role, name, onLeave }: Desk & { onLeave: () => void }) {
  const p2p = useP2PRoom({ room, name });
  const seat: Seat = role === "host" ? 1 : 2;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const matchRef = useRef<Match | null>(null);
  const clientRef = useRef<ClientView>(emptyClient());
  const inputRef = useRef<Input>({ ...IDLE });
  const guestInput = useRef<Input>({ ...IDLE });
  const stick = useRef<Stick>({ x: 0, y: 0, on: false });
  const keys = useRef(new Set<string>());
  const armed = useRef(false);
  const net = useRef(p2p);
  net.current = p2p;
  const [hud, setHud] = useState<Snap | null>(null);
  const [copied, setCopied] = useState(false);

  const friend = p2p.peers.find((peer) => peer.connectionState === "connected") ?? null;
  const failed =
    !friend && p2p.peers.some((peer) => peer.connectionState === "failed");

  useEffect(() => {
    const read = () => {
      const mine = inputRef.current;
      mine.steer = stick.current.on
        ? stick.current.x
        : keySteer(keys.current, "KeyA", "KeyD", "ArrowLeft", "ArrowRight");
      mine.boost = stick.current.on ? stick.current.y < -0.45 : keys.current.has("Space");
    };
    if (role === "host") {
      armed.current = false;
      const match = createMatch(performance.now());
      rename(match, 1, name);
      matchRef.current = match;
      let last = performance.now();
      let sent = 0;
      let raf = 0;
      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const live = matchRef.current;
        if (!live) return;
        read();
        if (armed.current) step(live, dt, inputRef.current, guestInput.current, now);
        const view = snapshot(live);
        paint(canvasRef.current, armed.current ? view : null, 1);
        if (armed.current && now - sent >= 50) {
          net.current.broadcast({ t: "snap", snap: view });
          sent = now;
          setHud(view);
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        matchRef.current = null;
        armed.current = false;
      };
    }

    let lastSent = 0;
    let helloAt = 0;
    let raf = 0;
    const frame = (now: number) => {
      read();
      const peer = net.current.peers.find((item) => item.connectionState === "connected");
      if (peer && !clientRef.current.shown && now - helloAt > 400) {
        net.current.send({ t: "hello", name }, peer.id);
        helloAt = now;
      }
      if (peer && now - lastSent >= 50) {
        net.current.broadcast({ t: "input", steer: inputRef.current.steer, boost: inputRef.current.boost });
        lastSent = now;
      }
      paint(canvasRef.current, pose(clientRef.current, now), 2);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [role, name]);

  useEffect(() => {
    return p2p.onMessage((from, data) => {
      if (!data || typeof data !== "object") return;
      const msg = data as Record<string, unknown>;
      if (role === "host") {
        const match = matchRef.current;
        if (!match) return;
        if (msg.t === "hello" && typeof msg.name === "string") {
          rename(match, 2, msg.name);
          if (!armed.current) {
            restartRound(match, performance.now());
            armed.current = true;
          }
          const view = snapshot(match);
          net.current.send({ t: "snap", snap: view }, from);
          setHud(view);
          return;
        }
        if (msg.t === "input") {
          guestInput.current = {
            steer: typeof msg.steer === "number" ? msg.steer : 0,
            boost: msg.boost === true,
          };
          return;
        }
        if (msg.t === "request" && sendRequest(match, 2)) publish(match, from);
        if (msg.t === "accept" && acceptRequest(match, 2, performance.now())) publish(match, from);
        if (msg.t === "decline" && declineRequest(match, 2)) publish(match, from);
        return;
      }
      if (msg.t !== "snap" || !isSnap(msg.snap)) return;
      if (acceptNewerSnap(clientRef.current, msg.snap, performance.now()) !== "stale") {
        setHud(pose(clientRef.current, performance.now()));
      }
    });
  }, [p2p.onMessage, role]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keys.current.add(e.code);
      if (e.code === "Space") e.preventDefault();
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const act = (kind: "request" | "accept" | "decline") => {
    if (role === "guest") {
      const peer = friend?.id;
      p2p.send({ t: kind }, peer);
      return;
    }
    const match = matchRef.current;
    if (!match) return;
    const now = performance.now();
    if (kind === "request") sendRequest(match, 1);
    if (kind === "accept") acceptRequest(match, 1, now);
    if (kind === "decline") declineRequest(match, 1);
    publish(match, friend?.id);
  };

  const waiting = role === "host" ? !armed.current && !hud : !hud;
  const link = !p2p.joined ? "Connecting…" : friend ? "Friend's phone is in" : "Waiting for the other phone";

  return (
    <div className="relative h-dvh bg-bg text-fg">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full touch-none" />
      <header className="safe-top absolute inset-x-0 top-0 z-10 flex flex-col gap-3 p-4">
        <div className="pointer-events-none flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-primary">{link}</p>
            <p className="truncate font-display text-2xl leading-none">{name}</p>
          </div>
          <p className="shrink-0 rounded-full bg-bg/80 px-3 py-1 text-sm">Length {Math.floor(hud?.snakes[seat - 1]?.length ?? 0)}</p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <p className="mr-auto font-display text-2xl tracking-[0.22em]">{room}</p>
          <button
            type="button"
            onClick={() => {
              const text = shareLink(room);
              void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false));
            }}
            className="h-11 rounded-full border border-border bg-bg/80 px-3 text-xs"
          >
            {copied ? "Link copied" : "Copy link"}
          </button>
          <button type="button" onClick={onLeave} className="h-11 rounded-full border border-border bg-bg/80 px-3 text-xs">
            Leave
          </button>
        </div>
      </header>
      {failed && (
        <Card>
          <h2 className="font-display text-3xl">Can't reach that phone</h2>
          <p className="mt-2 text-sm text-muted">The two phones couldn't open a direct line. Leave and try the code again.</p>
        </Card>
      )}
      {waiting && !failed && (
        <Card>
          <p className="text-xs tracking-[0.16em] text-primary uppercase">{role === "host" ? "Your code" : "Joining"}</p>
          <h2 className="mt-1 font-display text-5xl tracking-[0.18em]">{room}</h2>
          <p className="mt-3 text-sm text-muted">
            {role === "host"
              ? "On their phone, open this game and enter the code. Or send them the link."
              : "This phone is waiting for their arena. Your snake starts on the same round as theirs."}
          </p>
          {role === "host" && (
            <p className="mt-3 break-all text-xs text-muted">{shareLink(room)}</p>
          )}
        </Card>
      )}
      <PlayChrome seat={seat} snap={hud} onSend={() => act("request")} onAccept={() => act("accept")} onDecline={() => act("decline")} />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between p-4">
        <ThumbStick label="Steer" onVec={(x, y, on) => { stick.current = { x, y, on }; }} />
        <p className="pointer-events-none pb-2 text-right text-[0.7rem] text-muted">A and D turn. Space boosts.</p>
      </div>
    </div>
  );

  function publish(match: Match, to?: string) {
    const view = snapshot(match);
    net.current.broadcast({ t: "snap", snap: view });
    if (to) net.current.send({ t: "snap", snap: view }, to);
    setHud(view);
  }
}

function PlayChrome({
  seat,
  snap,
  onSend,
  onAccept,
  onDecline,
}: {
  seat: Seat;
  snap: Snap | null;
  onSend: () => void;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const me = snap?.snakes[seat - 1];
  const other = snap?.snakes[seat === 1 ? 1 : 0];
  const countdown = snap?.phase === "countdown" ? Math.min(3, Math.max(1, Math.ceil((snap.startsAt - snap.now) / 1000))) : null;
  const iLost = Boolean(me && !me.alive);
  const theyAsked = snap?.requestFrom != null && snap.requestFrom === other?.seat;
  const iAsked = snap?.requestFrom === seat;
  return (
    <>
      {countdown != null && snap?.phase === "countdown" && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center font-display text-7xl">{countdown}</p>
      )}
      {iLost && !iAsked && !theyAsked && (
        <Card>
          <p className="text-xs tracking-[0.16em] text-muted uppercase">You lost</p>
          <h2 className="mt-1 font-display text-3xl">Send a game request</h2>
          <p className="mt-2 text-sm text-muted">They accept on their phone. Both start on the same snakes.</p>
          <button type="button" onClick={onSend} className="mt-4 h-12 w-full rounded-xl bg-primary text-sm font-medium text-primary-fg">
            Send request
          </button>
        </Card>
      )}
      {iAsked && (
        <Card>
          <p className="text-sm text-muted">Waiting for {other?.name ?? "the other phone"} to accept.</p>
        </Card>
      )}
      {theyAsked && (
        <Card>
          <p className="text-xs tracking-[0.16em] text-primary uppercase">Game request</p>
          <h2 className="mt-1 font-display text-3xl">{other?.name} wants a rematch</h2>
          <p className="mt-2 text-sm text-muted">Accept and your phone snaps onto the new arena.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={onDecline} className="h-12 rounded-xl border border-border text-sm">
              Not now
            </button>
            <button type="button" onClick={onAccept} className="h-12 rounded-xl bg-primary text-sm font-medium text-primary-fg">
              Accept
            </button>
          </div>
        </Card>
      )}
    </>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-4 top-1/2 z-10 -translate-y-1/2 rounded-2xl border border-border bg-bg/92 p-4 backdrop-blur-sm">
      {children}
    </div>
  );
}

function ThumbStick({ label, onVec }: { label: string; onVec: (x: number, y: number, on: boolean) => void }) {
  const pad = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const vec = useRef(onVec);
  vec.current = onVec;

  useEffect(() => {
    const el = pad.current;
    const dot = knob.current;
    if (!el || !dot) return;
    let id: number | null = null;
    const place = (clientX: number, clientY: number) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let x = clientX - cx;
      let y = clientY - cy;
      const max = r.width * 0.36;
      const m = Math.hypot(x, y) || 1;
      if (m > max) {
        x = (x / m) * max;
        y = (y / m) * max;
      }
      dot.style.transform = `translate(${x}px, ${y}px)`;
      vec.current(x / max, y / max, true);
    };
    const end = (e: PointerEvent) => {
      if (id !== e.pointerId) return;
      id = null;
      dot.style.transform = "translate(0px, 0px)";
      vec.current(0, 0, false);
    };
    const down = (e: PointerEvent) => {
      id = e.pointerId;
      el.setPointerCapture(e.pointerId);
      place(e.clientX, e.clientY);
    };
    const move = (e: PointerEvent) => {
      if (id !== e.pointerId) return;
      place(e.clientX, e.clientY);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
  }, []);

  return (
    <div ref={pad} role="application" aria-label={label} className="relative size-24 touch-none rounded-full border border-border bg-bg/70">
      <div ref={knob} className="absolute top-1/2 left-1/2 size-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
    </div>
  );
}

function paint(canvas: HTMLCanvasElement | null, snap: Snap | null, seat: Seat) {
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2) return;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const me = snap?.snakes[seat - 1];
  const scale = Math.min(w, h) / (ARENA_R * 1.15);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-(me?.x ?? 0), -(me?.y ?? 0));
  const sky = ctx.createRadialGradient(0, 0, 40, 0, 0, ARENA_R);
  sky.addColorStop(0, "#2a2118");
  sky.addColorStop(1, "#140f0c");
  ctx.fillStyle = sky;
  ctx.beginPath();
  ctx.arc(0, 0, ARENA_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#e2b657";
  ctx.lineWidth = 6;
  ctx.stroke();
  if (!snap) {
    ctx.restore();
    return;
  }
  for (const bit of snap.food) {
    ctx.fillStyle = "#f4efe6";
    ctx.beginPath();
    ctx.arc(bit.x, bit.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const snake of snap.snakes) drawSnake(ctx, snake, snake.seat === seat);
  ctx.restore();
}

function drawSnake(ctx: CanvasRenderingContext2D, snake: Snap["snakes"][number], mine: boolean) {
  const color = `hsl(${snake.hue} 72% ${snake.alive ? 62 : 38}%)`;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = mine ? 14 : 12;
  ctx.globalAlpha = snake.alive ? 1 : 0.45;
  ctx.beginPath();
  const pts = snake.trail;
  if (pts.length > 0) {
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
    ctx.lineTo(snake.x, snake.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.translate(snake.x, snake.y);
  ctx.rotate(Math.atan2(-Math.cos(snake.heading), Math.sin(snake.heading)));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, mine ? 13 : 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#110e0c";
  ctx.beginPath();
  ctx.arc(6, -4.5, 2.1, 0, Math.PI * 2);
  ctx.arc(6, 4.5, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (!snake.alive) return;
  ctx.fillStyle = "#f4efe6";
  ctx.font = "600 13px Outfit, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(snake.name, snake.x, snake.y - 22);
}

function keySteer(keys: Set<string>, left: string, right: string, left2?: string, right2?: string) {
  let steer = 0;
  if (keys.has(left) || (left2 && keys.has(left2))) steer -= 1;
  if (keys.has(right) || (right2 && keys.has(right2))) steer += 1;
  return steer;
}

function shareLink(room: string) {
  if (typeof window === "undefined") return room;
  const url = new URL(window.location.href);
  url.searchParams.set("join", room);
  return url.toString();
}

function makeCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

function isSnap(value: unknown): value is Snap {
  if (!value || typeof value !== "object") return false;
  const snap = value as Snap;
  return typeof snap.round === "number" && Array.isArray(snap.snakes) && snap.snakes.length === 2;
}
