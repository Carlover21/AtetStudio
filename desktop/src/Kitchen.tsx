import { useEffect, useMemo, useState } from "react";
import { api, errText, type KitchenPlan, type KitchenState, type ProjectDetail, type RoomShape, type Run, type RunItem, type RunItemType } from "./api";
import { Button, Card, cx, ErrorNote, field, Segmented } from "./ui";

/** Kitchen builder: pick I / L / U, list the modules of each wall left to right; positions are computed (no x / y to type). */

type Shape = RoomShape["shape"];
const SHAPES: { id: Shape; label: string }[] = [
  { id: "I", label: "Linéaire (I)" },
  { id: "L", label: "En L" },
  { id: "U", label: "En U" },
];
const ITEM_LABEL: Record<RunItemType, string> = { base: "Bas", tall: "Colonne", wall: "Haut", appliance: "Appareil", gap: "Vide" };
const WIDTHS = [150, 200, 300, 400, 450, 500, 600, 700, 800, 900, 1000, 1200];
const UNSURE = "#e0632b";                     // « à vérifier » : estimated, to measure on site
const COLORS: Record<string, string> = { base: "#c9b79c", tall: "#8d7a63", wall: "none", appliance: "#b8c4cf" };

function newItem(type: RunItemType): RunItem {
  if (type === "appliance") return { type, width: 600, label: "Frigo", height: 1850, depth: 650 };
  if (type === "gap") return { type, width: 100 };
  if (type === "tall") return { type, width: 600, fronts: "doors", front_count: 2 };
  return { type, width: 600, fronts: "doors", front_count: type === "wall" ? 1 : 2 };
}

/** Which walls a shape uses, the corner owner first: I = main; L = main + next; U = main (back), previous (left), next (right). */
function wallsFor(shape: Shape, names: string[], s: number) {
  const n = names.length;
  const at = (i: number) => names[((i % n) + n) % n];
  if (shape === "I" || n < 2) return [at(s)];
  if (shape === "L") return [at(s), at(s + 1)];
  return [at(s), at(s - 1), at(s + 1)];
}

function ModuleBox({ it, line, onChange, onMove, onRemove, first, last }: {
  it: RunItem; line: "base" | "wall"; onChange: (x: RunItem) => void; onMove: (d: -1 | 1) => void; onRemove: () => void; first: boolean; last: boolean;
}) {
  const set = (p: Partial<RunItem>) => onChange({ ...it, ...p });
  const types: RunItemType[] = line === "base" ? ["base", "tall", "appliance", "gap"] : ["wall", "gap"];
  const isCab = it.type === "base" || it.type === "tall" || it.type === "wall";
  return (
    <div className={cx("w-[148px] shrink-0 rounded-[8px] border p-2 text-[11.5px]", it.type === "gap" ? "border-dashed border-line" : "border-line bg-black/[0.02]")}>
      <div className="mb-1 flex items-center gap-1">
        <select className={cx(field, "h-[26px] min-w-0 flex-1 px-1 text-[11.5px]")} value={it.type} onChange={(e) => onChange({ ...newItem(e.target.value as RunItemType), width: it.width })}>
          {types.map((t) => <option key={t} value={t}>{ITEM_LABEL[t]}</option>)}
        </select>
        <button type="button" className="px-1 text-ink-3 hover:text-ink disabled:opacity-30" disabled={first} onClick={() => onMove(-1)} title="Vers la gauche">◀</button>
        <button type="button" className="px-1 text-ink-3 hover:text-ink disabled:opacity-30" disabled={last} onClick={() => onMove(1)} title="Vers la droite">▶</button>
        <button type="button" className="px-1 text-ink-3 hover:text-red-500" onClick={onRemove} title="Retirer">✕</button>
      </div>
      <label className="flex items-center gap-1">
        <span className="w-[42px] text-ink-3">Largeur</span>
        <input className={cx(field, "num h-[26px] min-w-0 flex-1 px-1 text-[11.5px]")} type="number" list="atet-widths" step={1} value={it.width}
          onChange={(e) => set({ width: Math.max(0, Number(e.target.value)) })} />
      </label>
      {isCab && (
        <div className="mt-1 flex items-center gap-1">
          <select className={cx(field, "h-[26px] min-w-0 flex-1 px-1 text-[11.5px]")} value={it.fronts ?? "doors"} onChange={(e) => set({ fronts: e.target.value as RunItem["fronts"] })}>
            <option value="doors">Portes</option>
            <option value="drawers">Tiroirs</option>
            <option value="none">Sans façade</option>
          </select>
          {it.fronts !== "none" && (
            <input className={cx(field, "num h-[26px] w-[38px] px-1 text-[11.5px]")} type="number" min={1} max={6} value={it.front_count ?? 1}
              onChange={(e) => set({ front_count: Math.max(1, Number(e.target.value)) })} title="Nombre de portes / tiroirs" />
          )}
        </div>
      )}
      {it.type === "appliance" && (
        <>
          <input className={cx(field, "mt-1 h-[26px] w-full px-1 text-[11.5px]")} value={it.label ?? ""} placeholder="Frigo, LV, LL…" onChange={(e) => set({ label: e.target.value })} />
          <label className="mt-1 flex items-center gap-1">
            <span className="w-[42px] text-ink-3">Haut.</span>
            <input className={cx(field, "num h-[26px] min-w-0 flex-1 px-1 text-[11.5px]")} type="number" value={it.height ?? 850} onChange={(e) => set({ height: Number(e.target.value) })} />
          </label>
        </>
      )}
      {isCab && (
        <input className={cx(field, "mt-1 h-[26px] w-full px-1 text-[11.5px]")} value={it.name ?? ""} placeholder={`${ITEM_LABEL[it.type]} ${it.width}`} onChange={(e) => set({ name: e.target.value || undefined })} />
      )}
    </div>
  );
}

function Line({ title, line, items, onChange, report }: { title: string; line: "base" | "wall"; items: RunItem[]; onChange: (x: RunItem[]) => void; report?: KitchenPlan["report"][number] }) {
  const move = (i: number, d: -1 | 1) => {
    const x = [...items];
    [x[i], x[i + d]] = [x[i + d], x[i]];
    onChange(x);
  };
  const adds: RunItemType[] = line === "base" ? ["base", "tall", "appliance", "gap"] : ["wall", "gap"];
  return (
    <div className="mt-2">
      <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px]">
        <span className="font-medium">{title}</span>
        {report && (
          <span className={cx("num", report.free < 0 ? "font-medium text-red-600" : "text-ink-3")}>
            {report.used} / {report.end - report.start} mm · {report.free < 0 ? `${-report.free} mm de trop` : `${report.free} mm libres`}
            {report.start > 0 && ` · départ à ${report.start} (angle)`}
          </span>
        )}
        <span className="flex-1" />
        {adds.map((t) => (
          <Button key={t} small variant="ghost" icon="plus" onClick={() => onChange([...items, newItem(t)])}>
            {ITEM_LABEL[t]}
          </Button>
        ))}
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {items.length === 0 && <div className="py-2 text-[12px] text-ink-4">Aucun module.</div>}
        {items.map((it, i) => (
          <ModuleBox key={i} it={it} line={line} first={i === 0} last={i === items.length - 1}
            onChange={(x) => onChange(items.map((y, k) => (k === i ? x : y)))} onMove={(d) => move(i, d)} onRemove={() => onChange(items.filter((_, k) => k !== i))} />
        ))}
      </div>
    </div>
  );
}

export function PlanView({ plan, used }: { plan: KitchenPlan; used: Set<string> }) {
  const P = (x: number, y: number) => [x, -y];                       // plan y up
  const pts = plan.walls.flatMap((w) => [P(w.o[0], w.o[1]), P(w.o[0] + w.d[0] * w.length, w.o[1] + w.d[1] * w.length)]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = 450;
  const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad];
  const at = (w: (typeof plan.walls)[number], along: number, inward: number) => P(w.o[0] + w.d[0] * along - w.n[0] * inward, w.o[1] + w.d[1] * along - w.n[1] * inward);
  const fs = Math.max(box[2], box[3]) / 45;
  return (
    <svg viewBox={box.join(" ")} className="h-[300px] w-full rounded-[8px] border border-line bg-white">
      {plan.walls.map((w, i) => {
        const a = at(w, 0, 0), b = at(w, w.length, 0), m = at(w, w.length / 2, -260);
        return (
          <g key={i}>
            {w.uncertain ? (
              <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={UNSURE} strokeWidth={45} strokeDasharray="140 90" />
            ) : (
              <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={used.has(w.name) ? "#222" : "#999"} strokeWidth={used.has(w.name) ? 60 : 30} strokeLinecap="square" />
            )}
            {w.openings.map((o, k) => {
              const p = at(w, o.from, 0), q = at(w, o.from + o.width, 0);
              return (
                <g key={k}>
                  <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={o.kind === "fenetre" ? "#5aa9e6" : "#f2f2f2"} strokeWidth={70} />
                  {o.uncertain && <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={UNSURE} strokeWidth={70} strokeDasharray="60 60" strokeOpacity={0.7} />}
                </g>
              );
            })}
            {w.points.map((p, k) => {
              const c = at(w, p.from, 60);
              return <circle key={k} cx={c[0]} cy={c[1]} r={45} fill={p.kind === "gaz" ? "#e8a33d" : p.kind === "eau" || p.kind === "evacuation" ? "#3d8be8" : "#bbb"}
                stroke={p.uncertain ? UNSURE : "none"} strokeWidth={22} strokeDasharray={p.uncertain ? "25 18" : undefined} />;
            })}
            <text x={m[0]} y={m[1]} fontSize={fs} textAnchor="middle" dominantBaseline="middle" fill={w.uncertain ? UNSURE : "#555"}>
              {w.name} · {w.length}{w.uncertain ? " ?" : ""}
            </text>
          </g>
        );
      })}
      {[...plan.items].sort((p, q) => (p.kind === "wall" ? 1 : 0) - (q.kind === "wall" ? 1 : 0)).map((it, i) => {
        const w = plan.walls[it.wall];
        const c = [at(w, it.from, 0), at(w, it.from + it.width, 0), at(w, it.from + it.width, it.depth), at(w, it.from, it.depth)];
        const mid = at(w, it.from + it.width / 2, it.depth / 2);
        return (
          <g key={i}>
            <polygon points={c.map((p) => p.join(",")).join(" ")} fill={COLORS[it.kind] ?? "#ddd"} fillOpacity={it.kind === "wall" ? 0 : 0.85}
              stroke={it.kind === "wall" ? "#7a5" : "#555"} strokeWidth={it.kind === "wall" ? 14 : 8} strokeDasharray={it.kind === "wall" ? "50 30" : undefined} />
            {it.kind !== "wall" && it.width >= 300 && (
              <text x={mid[0]} y={mid[1]} fontSize={fs * 0.8} textAnchor="middle" dominantBaseline="middle" fill="#222">{it.width}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function KitchenBuilder({ slug, hasCabinets, onSaved }: { slug: string; hasCabinets: boolean; onSaved: (p: ProjectDetail, text: string) => void }) {
  const [st, setSt] = useState<KitchenState | null>(null);
  const [shape, setShape] = useState<Shape>("L");
  const [main, setMain] = useState(0);
  const [room, setRoom] = useState<RoomShape>({ shape: "L", a: 3600, b: 3000, height: 2500 });
  const [runs, setRuns] = useState<Run[]>([]);
  const [plan, setPlan] = useState<KitchenPlan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api.kitchen(slug).then((k) => {
      setSt(k);
      if (k.room) setRoom(k.room);
      const names = k.walls?.map((w) => w.name) ?? ["Face 1", "Face 2", "Face 3", "Face 4"];
      if (k.runs?.length) {
        const sh: Shape = k.runs.length >= 3 ? "U" : k.runs.length === 2 ? "L" : "I";
        setShape(k.room?.shape ?? sh);
        setMain(Math.max(0, names.indexOf(k.runs[0].wall)));
        setRuns(k.runs.map((r) => ({ ...r, base: r.base ?? [], wall_units: r.wall_units ?? [] })));
      } else {
        setRuns(wallsFor("L", names, 0).map((w) => ({ wall: w, base: [], wall_units: [] })));
      }
    }).catch((e) => setErr(errText(e)));
  }, [slug]);

  const names = useMemo(() => st?.walls?.map((w) => w.name) ?? ["Face 1", "Face 2", "Face 3", "Face 4"], [st]);
  const roomArg = st && !st.walls ? { ...room, shape } : null;

  const reshape = (sh: Shape, s: number) => {
    setShape(sh);
    setMain(s);
    setRuns((old) => wallsFor(sh, names, s).map((w) => {
      const r = old.find((x) => x.wall === w);
      return r ?? { wall: w, base: [], wall_units: [] };
    }));
  };

  // live plan (debounced)
  useEffect(() => {
    if (!st) return;
    const id = setTimeout(() => {
      api.kitchenPlan(slug, runs, roomArg).then((p) => (setPlan(p), setErr(null))).catch((e) => setErr(errText(e)));
    }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, st, runs, JSON.stringify(roomArg)]);

  const save = (draw: boolean) => {
    if (hasCabinets && !confirm("Enregistrer cette implantation remplace la liste des meubles du projet (et le plan DXF de la cuisine). Continuer ?")) return;
    setBusy(draw ? "draw" : "save");
    setErr(null);
    api.kitchenSave(slug, runs, roomArg, draw)
      .then((r) => onSaved(r.project, r.text))
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(null));
  };

  if (!st) return err ? <ErrorNote>{err}</ErrorNote> : null;
  const rep = (wall: string, line: "base" | "wall") => plan?.report.find((p) => p.name === wall && p.line === line);
  const over = plan?.report.some((p) => p.free < 0);
  const lengthOf = (w: string) => st.walls?.find((x) => x.name === w)?.length ?? (Number(w.replace(/\D/g, "")) % 2 === 1 ? room.a : room.b);

  return (
    <Card className="overflow-hidden">
      <datalist id="atet-widths">{WIDTHS.map((w) => <option key={w} value={w} />)}</datalist>
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4 pb-2">
        <h2 className="text-[14px] font-semibold">Plan de cuisine</h2>
        <Segmented small value={shape} options={SHAPES} onChange={(v) => reshape(v, main)} />
        <label className="flex items-center gap-1.5 text-[12px] text-ink-3">
          {shape === "U" ? "Mur du fond" : "Mur principal"}
          <select className={cx(field, "h-[28px] px-1 text-[12px]")} value={main} onChange={(e) => reshape(shape, Number(e.target.value))}>
            {names.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
        </label>
        {!st.walls && (
          <>
            <label className="flex items-center gap-1 text-[12px] text-ink-3">Face 1
              <input className={cx(field, "num h-[28px] w-[76px] px-1")} type="number" value={room.a} onChange={(e) => setRoom({ ...room, a: Number(e.target.value) })} /></label>
            <label className="flex items-center gap-1 text-[12px] text-ink-3">Face 2
              <input className={cx(field, "num h-[28px] w-[76px] px-1")} type="number" value={room.b} onChange={(e) => setRoom({ ...room, b: Number(e.target.value) })} /></label>
          </>
        )}
      </div>
      <div className="px-5 text-[12px] text-ink-3">
        {st.walls ? "Murs du relevé du projet." : "Pas de relevé : pièce rectangulaire avec ces longueurs."} Les modules se suivent de gauche à droite (vu de l'intérieur) ; le premier mur de la liste garde l'angle, l'autre commence une profondeur plus loin. Les hauts sautent par-dessus les colonnes et le frigo.
        {st.legacy && " L'implantation existante (faite par positions) a été reprise avec des « Vides » pour garder les mêmes emplacements."}
      </div>
      <div className="grid grid-cols-1 gap-3 px-5 py-3 xl:grid-cols-[1fr_420px]">
        <div className="min-w-0 space-y-3">
          {runs.map((r, ri) => (
            <div key={r.wall} className="rounded-[10px] border border-line px-3 py-2">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="font-semibold">{r.wall}</span>
                <span className="num text-ink-3">{lengthOf(r.wall)} mm</span>
                {ri === 0 && runs.length > 1 && <span className="text-[11px] text-ink-4">garde l'angle</span>}
                {r.start !== undefined && r.start !== null && (
                  <button type="button" className="text-[11px] text-ink-3 underline" onClick={() => setRuns(runs.map((x, k) => (k === ri ? { ...x, start: undefined } as Run : x)))}>
                    départ fixé à {String(r.start)} mm — passer en auto
                  </button>
                )}
              </div>
              <Line title="Bas, colonnes, appareils" line="base" items={r.base} report={rep(r.wall, "base")} onChange={(x) => setRuns(runs.map((y, k) => (k === ri ? { ...y, base: x } : y)))} />
              <Line title="Hauts" line="wall" items={r.wall_units} report={rep(r.wall, "wall")} onChange={(x) => setRuns(runs.map((y, k) => (k === ri ? { ...y, wall_units: x } : y)))} />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          {plan && <PlanView plan={plan} used={new Set(runs.map((r) => r.wall))} />}
          {plan?.warnings.map((w) => <div key={w} className="text-[12px] text-red-600">{w}</div>)}
          {plan?.error && <div className="text-[12px] text-red-600">{plan.error}</div>}
          {err && <ErrorNote>{err}</ErrorNote>}
          <div className="flex flex-wrap gap-1.5">
            <Button small variant="primary" disabled={!!busy || !!over || !!plan?.error} onClick={() => save(false)}>
              {busy === "save" ? "Enregistrement…" : "Enregistrer l'implantation"}
            </Button>
            <Button small disabled={!!busy || !!over || !!plan?.error} onClick={() => save(true)}>
              {busy === "draw" ? "Dessin dans SketchUp…" : "Enregistrer et dessiner"}
            </Button>
          </div>
          <div className="text-[11px] text-ink-4">Plan : traits pleins = bas / colonnes / appareils, pointillés verts = hauts, bleu = fenêtres, orange = gaz, pointillés orange = à vérifier.</div>
        </div>
      </div>
    </Card>
  );
}
