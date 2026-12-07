// 3D view of the project's kitchen with plain CSS 3D transforms (no WebGL, no extra dependency).
// Same data as the kitchen plan (api.kitchen + api.kitchenPlan); heights come from the project's cabinets.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api, errText, type Cabinet, type KitchenPlan, type PlanItem, type PlanWall } from "./api";
import { ErrorNote, Loading } from "./ui";

const DEFAULT_H: Record<string, number> = { base: 860, wall: 720, tall: 2000, appliance: 860 };
const WALL_H = 300;       // walls drawn as low planes so they never hide the units
const PLINTH_SETBACK = 50;
const VIEW_H = 520;       // px
const EDGE = "1px solid rgba(60,50,35,.45)";

type Look = { top: string; front: string; side: string; bottom: string };
const CREAM: Look = { top: "#faf6ec", front: "#f3ead8", side: "#e3d7bf", bottom: "#d6c9ae" };
const APPLIANCE: Look = { top: "#eef0f2", front: "#dfe3e7", side: "#c9ced4", bottom: "#b9bfc6" };
const PLINTH: Look = { top: "#6d655a", front: "#5a534a", side: "#4d473f", bottom: "#4d473f" };

type V2 = [number, number];
// plan (y up) -> CSS plane (y down); then the CSS scene is tilted so +z points up on screen
const css = (x: number, y: number): V2 => [x, -y];

function face(w: number, h: number, transform: string, bg: string, title?: string) {
  const st: CSSProperties = {
    position: "absolute", left: 0, top: 0, width: w, height: h, transformOrigin: "0 0", transform,
    background: bg, border: EDGE, boxSizing: "border-box", backfaceVisibility: "visible",
  };
  return <div style={st} title={title} />;
}

/** A W×D×H box whose local x runs along `ax`, local y along `ay` (front at y = 0), placed at `at` (CSS px) and height z. */
function Cuboid({ at, ax, ay, z, W, D, H, look, title }: { at: V2; ax: V2; ay: V2; z: number; W: number; D: number; H: number; look: Look; title?: string }) {
  const m = `matrix3d(${ax[0]},${ax[1]},0,0,${ay[0]},${ay[1]},0,0,0,0,1,0,${at[0]},${at[1]},${z},1)`;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, transformStyle: "preserve-3d", transformOrigin: "0 0", transform: m }}>
      {face(W, D, "translateZ(0px)", look.bottom)}
      {face(W, D, `translateZ(${H}px)`, look.top, title)}
      {face(W, H, `translate3d(0px,0px,${H}px) rotateX(-90deg)`, look.front, title)}
      {face(D, H, `translate3d(0px,0px,${H}px) rotateX(-90deg) rotateY(-90deg)`, look.side)}
      {face(D, H, `translate3d(${W}px,0px,${H}px) rotateX(-90deg) rotateY(-90deg)`, look.side)}
    </div>
  );
}

/** A vertical plane standing on a wall line (local x along the wall). */
function WallPlane({ at, ax, ay, W, H, bg }: { at: V2; ax: V2; ay: V2; W: number; H: number; bg: string }) {
  const m = `matrix3d(${ax[0]},${ax[1]},0,0,${ay[0]},${ay[1]},0,0,0,0,1,0,${at[0]},${at[1]},0,1)`;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, transformStyle: "preserve-3d", transformOrigin: "0 0", transform: m }}>
      {face(W, H, `translate3d(0px,0px,${H}px) rotateX(-90deg)`, bg)}
    </div>
  );
}

function Scene({ plan, cabinets }: { plan: KitchenPlan; cabinets: Cabinet[] }) {
  const [angle, setAngle] = useState(-35);
  const drag = useRef<{ x: number; a: number } | null>(null);
  const byName = new Map(cabinets.map((c) => [c.spec.name, c.spec]));

  // bounds of the walls (mm, CSS plane) -> scale to fit
  const pts = plan.walls.flatMap((w) => [css(w.o[0], w.o[1]), css(w.o[0] + w.d[0] * w.length, w.o[1] + w.d[1] * w.length)]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const ext = Math.max(x1 - x0, y1 - y0, 1500);
  const heightOf = (it: PlanItem) => {
    const spec = byName.get(it.name);
    const plinth = it.kind === "base" || it.kind === "tall" ? (spec?.plinth ?? 100) : 0;
    return (it.z || 0) + plinth + (spec?.height ?? DEFAULT_H[it.kind] ?? 860);
  };
  const maxTop = Math.max(WALL_H, ...plan.items.map(heightOf));
  // px per mm: at rotateX(60deg) the floor's diagonal shows at ~0.71·ext and heights at ~0.87·z; both fit in VIEW_H
  const s = (VIEW_H * 0.88) / (ext * 0.71 + maxTop * 0.87);
  const cx = ((x0 + x1) / 2) * s, cy = ((y0 + y1) / 2) * s;
  const originTop = VIEW_H / 2 + (maxTop * s * 0.87) / 2; // floor centre below the middle, by half the tallest unit

  const frame = (w: PlanWall) => {
    const ax = css(w.d[0], w.d[1]);           // along the wall
    const ay = css(w.n[0], w.n[1]);           // from the room toward the wall (front -> back)
    return { ax, ay };
  };
  const pos = (w: PlanWall, along: number, inward: number): V2 => {
    const p = css(w.o[0] + w.d[0] * along - w.n[0] * inward, w.o[1] + w.d[1] * along - w.n[1] * inward);
    return [p[0] * s, p[1] * s];
  };

  const item = (it: PlanItem, i: number) => {
    const w = plan.walls[it.wall];
    if (!w) return [];
    const { ax, ay } = frame(w);
    const spec = byName.get(it.name);
    const H = spec?.height ?? DEFAULT_H[it.kind] ?? 860;
    const plinth = it.kind === "base" || it.kind === "tall" ? (spec?.plinth ?? 100) : 0;
    const look = it.kind === "appliance" ? APPLIANCE : CREAM;
    const front = pos(w, it.from, it.depth); // front-left corner, seen from the room
    const z = (it.z || 0) * s;
    const out = [
      <Cuboid key={`b${i}`} at={front} ax={ax} ay={ay} z={z + plinth * s} W={it.width * s} D={it.depth * s} H={H * s} look={look} title={it.name} />,
    ];
    if (plinth > 0 && it.depth > PLINTH_SETBACK) {
      out.push(
        <Cuboid key={`p${i}`} at={pos(w, it.from, it.depth - PLINTH_SETBACK)} ax={ax} ay={ay} z={z}
          W={it.width * s} D={(it.depth - PLINTH_SETBACK) * s} H={plinth * s} look={PLINTH} />,
      );
    }
    return out;
  };

  const pad = 600 * s, grid = 500 * s;
  const floor: CSSProperties = {
    position: "absolute", left: x0 * s - pad, top: y0 * s - pad, width: (x1 - x0) * s + 2 * pad, height: (y1 - y0) * s + 2 * pad,
    background: "#f7f5f1",
    backgroundImage: "linear-gradient(rgba(0,0,0,.08) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,.08) 1px, transparent 1px)",
    backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${pad - x0 * s}px ${pad - y0 * s}px`, // grid lines on the plan's 0 / 500 / 1000… mm
    border: "1px solid rgba(0,0,0,.12)",
  };

  return (
    <div
      className="relative w-full cursor-grab touch-none overflow-hidden rounded-[8px] border border-line bg-white select-none active:cursor-grabbing"
      style={{ height: VIEW_H }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, a: angle };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => drag.current && setAngle(drag.current.a + (e.clientX - drag.current.x) * 0.4)}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <div style={{ position: "absolute", left: "50%", top: originTop, transformStyle: "preserve-3d" }}>
        <div style={{ position: "absolute", left: 0, top: 0, transformStyle: "preserve-3d", transform: `rotateX(60deg) rotateZ(${angle}deg) translate3d(${-cx}px, ${-cy}px, 0px)` }}>
          <div style={floor} />
          {plan.walls.map((w, i) => {
            const { ax, ay } = frame(w);
            return (
              <div key={`w${i}`} style={{ position: "absolute", left: 0, top: 0, transformStyle: "preserve-3d" }}>
                <WallPlane at={pos(w, 0, 0)} ax={ax} ay={ay} W={w.length * s} H={WALL_H * s} bg="#3b3631" />
                {w.openings.map((o, k) => (
                  <WallPlane key={k} at={pos(w, o.from, 2)} ax={ax} ay={ay} W={o.width * s} H={WALL_H * s} bg={o.kind === "fenetre" ? "#9fd0f5" : "#e9e6e1"} />
                ))}
              </div>
            );
          })}
          {plan.items.flatMap(item)}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-ink-4">Glissez pour tourner</div>
    </div>
  );
}

export function Kitchen3D({ slug, cabinets, version }: { slug: string; cabinets: Cabinet[]; version: number }) {
  const [plan, setPlan] = useState<KitchenPlan | null>(null);
  const [empty, setEmpty] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setErr(null);
    api.kitchen(slug)
      .then((k) => {
        if (!k.runs?.length) return null;
        const runs = k.runs.map((r) => ({ ...r, base: r.base ?? [], wall_units: r.wall_units ?? [] }));
        const roomArg = k.walls ? null : k.room;
        return api.kitchenPlan(slug, runs, roomArg);
      })
      .then((p) => {
        if (!live) return;
        setPlan(p);
        setEmpty(!p || !!p.error || p.items.length === 0 || p.walls.length === 0);
      })
      .catch((e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [slug, version]);

  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (empty) return <div className="text-[13px] text-ink-3">Aucune implantation : faites d'abord le plan de cuisine.</div>;
  if (!plan) return <Loading />;
  return <Scene plan={plan} cabinets={cabinets} />;
}
