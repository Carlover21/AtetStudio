import { useEffect, useMemo, useState } from "react";
import { api, basename, errText, type Atelier, type DxfView, type LayerCheck, type ProjectCard, type ProjectDetail } from "./api";
import { Button, Card, cx, ErrorNote, field, Status, Toolbar } from "./ui";

const COLORS = ["#e08a2e", "#4aa3ff", "#5ccf7a", "#e05d8a", "#b38cff", "#e6d15c", "#5cd6d6", "#ff7a5c"];

/** The DXF drawn as SVG, one colour per layer (DXF y goes up, SVG y goes down). */
function Preview({ v, hidden }: { v: DxfView; hidden: Set<string> }) {
  const [x0, y0, x1, y1] = v.box;
  const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1), pad = Math.max(w, h) * 0.03;
  const color = useMemo(() => Object.fromEntries(Object.keys(v.layers).map((l, i) => [l, COLORS[i % COLORS.length]])), [v.layers]);
  const Y = (y: number) => y1 - y + y0;
  const stroke = Math.max(w, h) / 600;
  return (
    <svg viewBox={`${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}`} className="h-[440px] w-full rounded-[14px] bg-[#111]" role="img" aria-label={`Aperçu de ${v.name}`}>
      {v.shapes.map((s, i) => {
        if (hidden.has(s.l)) return null;
        const c = color[s.l];
        if (s.k === "circle") return <circle key={i} cx={s.c[0]} cy={Y(s.c[1])} r={s.r} fill="none" stroke={c} strokeWidth={stroke} />;
        if (s.k === "text") return <text key={i} x={s.at[0]} y={Y(s.at[1])} fontSize={s.h} fill={c}>{s.t}</text>;
        const pts = s.pts.map(([x, y]) => `${x},${Y(y)}`).join(" ");
        return s.k === "poly" && s.closed ? <polygon key={i} points={pts} fill="none" stroke={c} strokeWidth={stroke} /> : <polyline key={i} points={pts} fill="none" stroke={c} strokeWidth={stroke} />;
      })}
    </svg>
  );
}

/** 2020 CAD step: pick a project's DXF (or any file), see it, fix its layer names, check it, open it in 2020 CAD. */
export default function Cad2020() {
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [proj, setProj] = useState<ProjectDetail | null>(null);
  const [v, setV] = useState<DxfView | null>(null);
  const [check, setCheck] = useState<LayerCheck | null>(null);
  const [at, setAt] = useState<Atelier | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [rename, setRename] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api.projects().then(setProjects).catch(() => {});
    api.atelier().then(setAt).catch(() => {});
  }, []);

  const open = (path: string) => {
    setErr(null);
    setMsg(null);
    setCheck(null);
    setHidden(new Set());
    setRename({});
    api
      .viewDxf(path)
      .then((x) => {
        setV(x);
        return api.checkLayers(path).then(setCheck);
      })
      .catch((e) => setErr(errText(e)));
  };
  const doRename = (from: string) => {
    if (!v) return;
    const to = (rename[from] ?? "").trim();
    if (!to || to === from) return;
    api
      .renameLayer(v.path, from, to)
      .then((r) => {
        setV(r.view);
        setMsg(`« ${from} » renommé en « ${to} » (${r.renamed} éléments). L'ancien fichier est gardé en .bak.`);
        setRename((x) => ({ ...x, [from]: "" }));
        return api.checkLayers(v.path).then(setCheck);
      })
      .catch((e) => setErr(errText(e)));
  };

  return (
    <div className="mx-auto max-w-[1200px]">
      <Toolbar title="2020 CAD" sub="Voir un DXF, corriger ses calques, puis l'ouvrir dans 2020 CAD.">
        {v && (
          <Button variant="primary" onClick={() => api.open(v.path).catch((e) => setErr(errText(e)))}>
            Ouvrir dans 2020 CAD
          </Button>
        )}
      </Toolbar>
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <select className={field} value={proj?.slug ?? ""} onChange={(e) => (e.target.value ? api.project(e.target.value).then(setProj) : setProj(null))}>
            <option value="">Projet…</option>
            {projects.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
          {proj && (
            <select className={field} value={v?.path ?? ""} onChange={(e) => e.target.value && open(e.target.value)}>
              <option value="">Fichier DXF…</option>
              {proj.files.filter((f) => f.name.toLowerCase().endsWith(".dxf")).map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          <span className="text-[12px] text-ink-4">ou</span>
          <Button icon="folder" onClick={() => api.pick("dxf").then((p) => p && open(p))}>
            Autre fichier…
          </Button>
        </div>
      </Card>
      {err && (
        <div className="mt-[10px]">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {msg && (
        <Card className="mt-[10px] px-4 py-3">
          <Status tone="ok">{msg}</Status>
        </Card>
      )}
      {v && (
        <div className="mt-[10px] grid grid-cols-1 gap-[10px] min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="p-3">
            <div className="mb-2 flex items-center gap-2 px-1">
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{basename(v.path)}</span>
              {check && <Status tone={check.ok ? "ok" : "bad"}>{check.ok ? "Prêt pour 2020 CAM" : "Calques à corriger"}</Status>}
            </div>
            <Preview v={v} hidden={hidden} />
            {v.other > 0 && <div className="mt-1 px-1 text-[11.5px] text-ink-4">{v.other} élément(s) d'un autre type non affichés (arcs, blocs…).</div>}
          </Card>
          <Card className="p-3">
            <div className="px-1 pb-2 text-[13px] font-semibold">Calques</div>
            <div className="space-y-2">
              {Object.entries(v.layers).map(([name, n], i) => {
                const bad = check?.unknown_layers.includes(name);
                const typo = check?.probable_typos.find((t) => t.found === name);
                return (
                  <div key={name} className={cx("rounded-[12px] border px-3 py-2", bad ? "border-bad/40" : "border-line")}>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={!hidden.has(name)} aria-label={`Afficher ${name}`} onChange={() => setHidden((h) => { const x = new Set(h); x.has(name) ? x.delete(name) : x.add(name); return x; })} />
                      <span className="h-[10px] w-[10px] rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                      <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{name}</span>
                      <span className="num text-[11.5px] text-ink-4">{n}</span>
                    </div>
                    {bad && <div className="mt-1 text-[11.5px] text-bad">Calque inconnu de l'atelier{typo ? ` : sans doute « ${typo.expected} »` : ""}</div>}
                    <div className="mt-1.5 flex gap-1.5">
                      <input
                        className={cx(field, "h-[30px] min-w-0 flex-1 font-mono text-[12px]")}
                        list="atet-layers"
                        placeholder="Renommer en…"
                        value={rename[name] ?? (typo?.expected ?? "")}
                        onChange={(e) => setRename((x) => ({ ...x, [name]: e.target.value }))}
                      />
                      <Button small onClick={() => doRename(name)} disabled={!(rename[name] ?? typo?.expected ?? "").trim()}>
                        Renommer
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            <datalist id="atet-layers">{at?.allowedCadLayers.map((l) => <option key={l} value={l} />)}</datalist>
          </Card>
        </div>
      )}
    </div>
  );
}
