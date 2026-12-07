// 3D view of the project's kitchen with plain CSS 3D transforms (no WebGL, no extra dependency).
// With a kitchen plan (api.kitchen + api.kitchenPlan) it shows the plan's walls and units; without one
// (cabinets placed by x / y / z, as Claude or the cabinet form does) it shows the cabinets at their positions.
// Heights come from the project's cabinets, with the connector's defaults (cabinet.js TYPE_DEFAULTS).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api, errText, type Cabinet, type CabinetSpec, type KitchenPlan, type PlanItem, type PlanWall } from "./api";
import { ErrorNote, Loading } from "./ui";

// carcass sizes when a spec leaves them out (same as connector/server/cabinet.js); the plinth comes on top
const TYPE: Record<string, { height: number; depth: number; plinth: number }> = {
  base: { height: 760, depth: 530, plinth: 100 },
  wall: { height: 720, depth: 330, plinth: 0 },
  tall: { height: 2000, depth: 530, plinth: 100 },
  appliance: { height: 860, depth: 600, plinth: 0 },
};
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

/** One unit, in plan millimetres: front-left corner `at`, `ax` along its width, `ay` from its front to its back. */
type Box = { at: V2; ax: V2; ay: V2; W: number; D: number; H: number; z: number; plinth: number; kind: string; title: string };

const sizes = (kind: string, spec?: CabinetSpec) => {
  const d = TYPE[kind] ?? TYPE.base;
  return { H: spec?.height ?? d.height, D: spec?.depth ?? d.depth, plinth: kind === "base" || kind === "tall" ? (spec?.plinth ?? d.plinth) : 0 };
};

/** The plan's units on their walls. */
function planBoxes(plan: KitchenPlan, cabinets: Cabinet[]): Box[] {
  const byName = new Map(cabinets.map((c) => [c.spec.name, c.spec]));
  return plan.items.flatMap((it: PlanItem) => {
    const w = plan.walls[it.wall];
    if (!w) return [];
    const { H, plinth } = sizes(it.kind, byName.get(it.name));
    const at: V2 = [w.o[0] + w.d[0] * it.from - w.n[0] * it.depth, w.o[1] + w.d[1] * it.from - w.n[1] * it.depth];
    return [{ at, ax: [w.d[0], w.d[1]], ay: [w.n[0], w.n[1]], W: it.width, D: it.depth, H, z: it.z || 0, plinth, kind: it.kind, title: it.name }];
  });
}

/** Cabinets placed by position: x along the run, y from the front to the back, z = floor of the unit (under its plinth). */
function positionBoxes(cabinets: Cabinet[]): Box[] {
  return cabinets.map((c) => {
    const { H, D, plinth } = sizes(c.spec.type, c.spec);
    const p = c.position ?? { x: 0, y: 0, z: 0 };
    return { at: [p.x || 0, p.y || 0], ax: [1, 0], ay: [0, 1], W: c.spec.width ?? 600, D, H, z: p.z || 0, plinth, kind: c.spec.type, title: c.spec.name };
  });
}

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

function Scene({ walls, boxes }: { walls: PlanWall[]; boxes: Box[] }) {
  const [angle, setAngle] = useState(-35);
  const drag = useRef<{ x: number; a: number } | null>(null);

  // bounds of the walls and units (mm, CSS plane) -> scale to fit
  const pts = [
    ...walls.flatMap((w) => [css(w.o[0], w.o[1]), css(w.o[0] + w.d[0] * w.length, w.o[1] + w.d[1] * w.length)]),
    ...boxes.flatMap((b) => [css(b.at[0], b.at[1]), css(b.at[0] + b.ax[0] * b.W + b.ay[0] * b.D, b.at[1] + b.ax[1] * b.W + b.ay[1] * b.D)]),
  ];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const ext = Math.max(x1 - x0, y1 - y0, 1500);
  const maxTop = Math.max(WALL_H, ...boxes.map((b) => b.z + b.plinth + b.H));
  // px per mm: at rotateX(60deg) the floor's diagonal shows at ~0.71·ext and heights at ~0.87·z; both fit in VIEW_H
  const s = (VIEW_H * 0.88) / (ext * 0.71 + maxTop * 0.87);
  const cx = ((x0 + x1) / 2) * s, cy = ((y0 + y1) / 2) * s;
  const originTop = VIEW_H / 2 + (maxTop * s * 0.87) / 2; // floor centre below the middle, by half the tallest unit
  const P = (x: number, y: number): V2 => { const p = css(x, y); return [p[0] * s, p[1] * s]; };
  const V = (v: V2) => css(v[0], v[1]);

  const unit = (b: Box, i: number) => {
    const ax = V(b.ax), ay = V(b.ay);
    const out = [
      <Cuboid key={`b${i}`} at={P(b.at[0], b.at[1])} ax={ax} ay={ay} z={(b.z + b.plinth) * s} W={b.W * s} D={b.D * s} H={b.H * s}
        look={b.kind === "appliance" ? APPLIANCE : CREAM} title={b.title} />,
    ];
    if (b.plinth > 0 && b.D > PLINTH_SETBACK) {
      const at = P(b.at[0] + b.ay[0] * PLINTH_SETBACK, b.at[1] + b.ay[1] * PLINTH_SETBACK);
      out.push(<Cuboid key={`p${i}`} at={at} ax={ax} ay={ay} z={b.z * s} W={b.W * s} D={(b.D - PLINTH_SETBACK) * s} H={b.plinth * s} look={PLINTH} />);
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
  const wallAt = (w: PlanWall, along: number, out: number) => P(w.o[0] + w.d[0] * along + w.n[0] * out, w.o[1] + w.d[1] * along + w.n[1] * out);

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
          {walls.map((w, i) => {
            const ax = V([w.d[0], w.d[1]]), ay = V([w.n[0], w.n[1]]);
            return (
              <div key={`w${i}`} style={{ position: "absolute", left: 0, top: 0, transformStyle: "preserve-3d" }}>
                <WallPlane at={wallAt(w, 0, 0)} ax={ax} ay={ay} W={w.length * s} H={WALL_H * s} bg="#3b3631" />
                {w.openings.map((o, k) => (
                  <WallPlane key={k} at={wallAt(w, o.from, -2)} ax={ax} ay={ay} W={o.width * s} H={WALL_H * s} bg={o.kind === "fenetre" ? "#9fd0f5" : "#e9e6e1"} />
                ))}
              </div>
            );
          })}
          {boxes.flatMap(unit)}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-ink-4">Glissez pour tourner</div>
    </div>
  );
}

export function Kitchen3D({ slug, cabinets, version }: { slug: string; cabinets: Cabinet[]; version: number }) {
  const [plan, setPlan] = useState<KitchenPlan | null | undefined>(undefined); // undefined = loading, null = no usable plan
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setErr(null);
    setPlan(undefined);
    api.kitchen(slug)
      .then((k) => {
        if (!k.runs?.length) return null;
        const runs = k.runs.map((r) => ({ ...r, base: r.base ?? [], wall_units: r.wall_units ?? [] }));
        const roomArg = k.walls ? null : k.room;
        return api.kitchenPlan(slug, runs, roomArg);
      })
      .then((p) => live && setPlan(p && !p.error && p.items.length && p.walls.length ? p : null))
      .catch((e) => {
        if (!live) return;
        setPlan(null);
        if (!cabinets.length) setErr(errText(e)); // with cabinets, fall back to their positions
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, version]);

  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (plan === undefined) return <Loading />;
  if (plan) return <Scene walls={plan.walls} boxes={planBoxes(plan, cabinets)} />;
  if (!cabinets.length) return <div className="text-[13px] text-ink-3">Aucun meuble : faites le plan de cuisine ou ajoutez des meubles.</div>;
  return (
    <div className="space-y-2">
      <Scene walls={[]} boxes={positionBoxes(cabinets)} />
      <div className="text-[12px] text-ink-3">Pas de plan de cuisine : les meubles sont montrés à leurs positions (x, y, z), sans les murs.</div>
    </div>
  );
}
