import { useCallback, useEffect, useState } from "react";
import { api, errText, TYPE_DEFAULTS, TYPE_LABEL, when, type Cabinet, type CabinetSpec, type CabinetType, type Job, type LayerCheck, type ProjectDetail } from "./api";
import { isActive, useOnJobEnd } from "./Jobs";
import { KitchenBuilder } from "./Kitchen";
import { Kitchen3D } from "./Kitchen3D";
import { ReleveCard } from "./Releve";
import { Button, Card, cx, ErrorNote, field, Loading, Status, Toolbar } from "./ui";

const FRONT_LABEL = { doors: "Portes", drawers: "Tiroirs", none: "Sans façade" } as const;

function fullSpec(s: CabinetSpec) {
  const d = TYPE_DEFAULTS[s.type];
  return { width: 600, height: d.height, depth: d.depth, plinth: d.plinth, shelves: d.shelves, fronts: "doors", front_count: 1, thickness: 18, ...s } as Required<Pick<CabinetSpec, "width" | "height" | "depth" | "plinth" | "shelves" | "fronts" | "front_count" | "thickness">> & CabinetSpec;
}

/** Where a new cabinet goes: right of the last one of the same row (floor or wall). */
function nextPosition(cabs: Cabinet[], type: CabinetType) {
  const wall = type === "wall";
  const row = cabs.filter((c) => (c.spec.type === "wall") === wall);
  const x = row.reduce((m, c) => Math.max(m, c.position.x + (c.spec.width ?? 600)), 0);
  return { x, y: 0, z: TYPE_DEFAULTS[type].z };
}

function uniqueName(cabs: Cabinet[], base: string, skip = -1) {
  const taken = new Set(cabs.filter((_, i) => i !== skip).map((c) => c.spec.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}

function Num({ label, value, onChange, step = 1 }: { label: string; value: number | undefined; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="text-[12px] text-ink-3">
      {label}
      <input type="number" step={step} className={cx(field, "num mt-1 w-full")} value={value ?? ""} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Add or change one cabinet: the sizes, the fronts, where it stands; "Aperçu" asks the connector for the cut list. */
function CabinetForm({ slug, cabs, index, onSave, onCancel }: { slug: string; cabs: Cabinet[]; index: number | null; onSave: (c: Cabinet) => void; onCancel: () => void }) {
  const editing = index != null ? cabs[index] : null;
  const [c, setC] = useState<Cabinet>(() => {
    if (editing) return { ...editing, spec: fullSpec(editing.spec) };
    return { spec: fullSpec({ name: uniqueName(cabs, "Bas 600"), type: "base" }), position: nextPosition(cabs, "base"), drawn: false };
  });
  const [preview, setPreview] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const s = c.spec;
  const set = (patch: Partial<CabinetSpec>) => {
    setPreview(null);
    setC((x) => ({ ...x, spec: { ...x.spec, ...patch }, drawn: false }));
  };
  const setType = (type: CabinetType) => {
    const d = TYPE_DEFAULTS[type];
    setPreview(null);
    setC((x) => ({
      spec: { ...x.spec, type, height: d.height, depth: d.depth, plinth: d.plinth, shelves: d.shelves, name: editing ? x.spec.name : uniqueName(cabs, `${TYPE_LABEL[type]} ${x.spec.width ?? 600}`) },
      position: editing ? { ...x.position, z: d.z } : nextPosition(cabs, type),
      drawn: false,
    }));
  };
  const show = () =>
    api
      .preview(slug, s)
      .then((r) => (setPreview(r.text), setErr(null)))
      .catch((e) => setErr(errText(e)));

  return (
    <Card className="p-4">
      <div className="mb-3 text-[14px] font-semibold">{editing ? `Modifier « ${editing.spec.name} »` : "Ajouter un meuble"}</div>
      <div className="grid grid-cols-2 gap-3 min-[1100px]:grid-cols-4">
        <label className="col-span-2 text-[12px] text-ink-3">
          Nom
          <input className={cx(field, "mt-1 w-full")} value={s.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="text-[12px] text-ink-3">
          Type
          <select className={cx(field, "mt-1 w-full")} value={s.type} onChange={(e) => setType(e.target.value as CabinetType)}>
            {(Object.keys(TYPE_LABEL) as CabinetType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[12px] text-ink-3">
          Façades
          <select className={cx(field, "mt-1 w-full")} value={s.fronts} onChange={(e) => set({ fronts: e.target.value as CabinetSpec["fronts"] })}>
            {Object.entries(FRONT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <Num label="Largeur (mm)" value={s.width} onChange={(v) => set({ width: v })} />
        <Num label="Hauteur caisson (mm)" value={s.height} onChange={(v) => set({ height: v })} />
        <Num label="Profondeur (mm)" value={s.depth} onChange={(v) => set({ depth: v })} />
        <Num label="Plinthe / pieds (mm)" value={s.plinth} onChange={(v) => set({ plinth: v })} />
        <Num label={s.fronts === "drawers" ? "Nombre de tiroirs" : "Nombre de portes"} value={s.front_count} onChange={(v) => set({ front_count: v })} />
        <Num label="Étagères" value={s.fronts === "drawers" ? 0 : s.shelves} onChange={(v) => set({ shelves: v })} />
        <Num label="Épaisseur panneaux (mm)" value={s.thickness} onChange={(v) => set({ thickness: v })} />
        <div />
        <Num label="Position X (mm)" value={c.position.x} onChange={(v) => setC({ ...c, position: { ...c.position, x: v }, drawn: false })} />
        <Num label="Position Y (mm)" value={c.position.y} onChange={(v) => setC({ ...c, position: { ...c.position, y: v }, drawn: false })} />
        <Num label="Hauteur au sol Z (mm)" value={c.position.z} onChange={(v) => setC({ ...c, position: { ...c.position, z: v }, drawn: false })} />
      </div>
      {err && (
        <div className="mt-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {preview && <pre className="tc mt-3 overflow-auto rounded-[14px] bg-well p-3 text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{preview}</pre>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => onSave({ ...c, spec: { ...s, name: uniqueName(cabs, s.name.trim() || "Meuble", index ?? -1) } })} disabled={!s.name.trim()}>
          Enregistrer
        </Button>
        <Button icon="list" onClick={show}>
          Aperçu et liste de débit
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </Card>
  );
}

/** Atet's chain, one card per step: 1 SketchUp (Claude/app) → 2 DXF for 2020 CAD (app) → 3 2020 CAM (programmer,
 *  manual) → 4 CNC (send from the Machine screen; operator starts it). Each card says where the project stands
 *  and offers the one action that moves it forward. */
function Pipeline({ d, busy, onDrawAll, onDxfAll }: { d: ProjectDetail; busy: string | null; onDrawAll: () => void; onDxfAll: () => void }) {
  const cabs = d.project.cabinets;
  const drawn = cabs.filter((c) => c.drawn).length;
  const dxfNames = new Set(d.files.map((f) => f.name.toLowerCase()));
  // same rule as the connector's safeFileName, applied to the whole file name
  const safe = (n: string) => (n + ".dxf").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
  const withDxf = cabs.filter((c) => dxfNames.has(safe(c.spec.name))).length;
  const steps = [
    { n: 1, title: "Conception SketchUp", who: "Claude ou vous", state: cabs.length ? `${drawn}/${cabs.length} dessinés` : "aucun meuble", done: cabs.length > 0 && drawn === cabs.length, action: cabs.length > 0 && drawn < cabs.length ? <Button small variant="primary" onClick={onDrawAll} disabled={!!busy}>{busy === "drawAll" ? "Dessin…" : "Tout dessiner"}</Button> : null },
    { n: 2, title: "DXF pour 2020 CAD", who: "Atet Studio", state: cabs.length ? `${withDxf}/${cabs.length} fichiers` : "—", done: cabs.length > 0 && withDxf === cabs.length, action: cabs.length > 0 && withDxf < cabs.length ? <Button small variant="primary" onClick={onDxfAll} disabled={!!busy}>{busy === "dxfAll" ? "Création…" : "Créer tous les DXF"}</Button> : cabs.length > 0 ? <Button small onClick={() => api.reveal(d.dir + "\\DXF")}>Ouvrir le dossier DXF</Button> : null },
    { n: 3, title: "Usinage 2020 CAM", who: "Programmeur (manuel)", state: "importer les DXF, vérifier, enregistrer le .pgm", done: false, action: null },
    { n: 4, title: "Machine CNC", who: "Envoi puis opérateur", state: "programmes vérifiés uniquement", done: false, action: <Button small onClick={() => (location.hash = "#/machine")}>Aller à Machine</Button> },
  ];
  return (
    <div className="mb-[10px] grid grid-cols-2 gap-[10px] min-[1200px]:grid-cols-4">
      {steps.map((s) => (
        <Card key={s.n} className="flex flex-col p-4">
          <div className="flex items-center gap-2">
            <span className={cx("grid h-[22px] w-[22px] place-items-center rounded-full text-[12px] font-semibold", s.done ? "bg-ok text-black" : "bg-white/[0.1] text-ink")}>{s.done ? "✓" : s.n}</span>
            <span className="text-[13px] font-semibold">{s.title}</span>
          </div>
          <div className="mt-1 text-[11.5px] text-ink-4">{s.who}</div>
          <div className="mt-1 text-[12.5px] text-ink-2">{s.state}</div>
          {s.action && <div className="mt-auto pt-3">{s.action}</div>}
        </Card>
      ))}
    </div>
  );
}

function LayerVerdict({ r }: { r: LayerCheck }) {
  return (
    <div className={cx("mt-1 rounded-[12px] px-3 py-2 text-[12px]", r.ok ? "bg-ok/10 text-ok" : "bg-bad-soft text-bad")}>
      <div className="font-medium">{r.ok ? "Calques conformes : prêt pour 2020 CAM" : "À corriger avant 2020 CAM"}</div>
      {r.unknown_layers.length > 0 && <div>Calques inconnus : {r.unknown_layers.join(", ")}</div>}
      {r.probable_typos.map((t) => (
        <div key={t.found}>
          « {t.found} » devrait sans doute être « {t.expected} »
        </div>
      ))}
      {r.empty_drawing && <div>Le dessin est vide.</div>}
    </div>
  );
}

/** GO PROD to 2020 CAM: copies the latest cut list (CSV) and per-part DXF into Base CAD's Exports folder. */
function CamSendCard({ slug }: { slug: string }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    setOut(null);
    try {
      setOut((await api.camSend(slug)).text);
    } catch (e) {
      const m = errText(e);
      if (!m.includes("EXISTE :")) setErr(m);
      else if (confirm(`${m.replace(/^.*EXISTE : /, "").replace(/ Relancez avec overwrite.*$/, "")}\n\nRemplacer l'envoi précédent ?`)) {
        try {
          setOut((await api.camSend(slug, true)).text);
        } catch (e2) {
          setErr(errText(e2));
        }
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-3">
        <div className="text-[13px]">
          <span className="font-semibold">Production 2020 CAM</span>
          <span className="ml-2 text-ink-3">la dernière liste GO PROD (CSV) et les DXF des pièces, copiés dans les Exports de Base CAD</span>
        </div>
        <Button small variant="primary" onClick={send} disabled={busy}>
          {busy ? "Envoi…" : "Envoyer à 2020 CAM"}
        </Button>
      </div>
      {err && (
        <div className="px-5 pb-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {out && (
        <div className="border-t border-line px-5 py-3">
          <pre className="tc max-h-[220px] overflow-auto text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{out}</pre>
        </div>
      )}
    </Card>
  );
}

/** A card that makes one of the project's PDF dossiers (validation, GO PROD) and opens it. */
function DossierCard({ title, hint, label, make }: { title: string; hint: string; label: string; make: () => Promise<{ text: string; pdf: string | null }> }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text: string; pdf: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    setOut(null);
    try {
      setOut(await make());
    } catch (e) {
      setErr(errText(e)); // e.g. « Il manque releve.json / implantation.json : … », shown as is
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-3">
        <div className="text-[13px]">
          <span className="font-semibold">{title}</span>
          <span className="ml-2 text-ink-3">{hint}</span>
        </div>
        <div className="flex shrink-0 gap-1.5">
          {out?.pdf && (
            <Button small onClick={() => api.open(out.pdf!).catch((e) => setErr(errText(e)))}>
              Ouvrir le PDF
            </Button>
          )}
          <Button small variant="primary" onClick={run} disabled={busy}>
            {busy ? "Préparation…" : label}
          </Button>
        </div>
      </div>
      {err && (
        <div className="px-5 pb-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {out && (
        <div className="border-t border-line px-5 py-3">
          <pre className="tc max-h-[220px] overflow-auto text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{out.text}</pre>
        </div>
      )}
    </Card>
  );
}

export default function Project({ slug, jobs }: { slug: string; jobs: Job[]; openJob: (id: number) => void }) {
  const [d, setD] = useState<ProjectDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<number | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [out, setOut] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, LayerCheck>>({});
  const [showKitchen, setShowKitchen] = useState(false);
  const [show3d, setShow3d] = useState<boolean | null>(null); // null = default: open when the project has cabinets
  const load = useCallback(() => api.project(slug).then(setD).catch((e) => setErr(errText(e))), [slug]);
  useEffect(() => {
    setD(null);
    setForm(null);
    setShow3d(null);
    setOut(null);
    load();
  }, [load]);
  const mine = jobs.filter((j) => j.slug === slug && j.kind === "ask");
  useOnJobEnd(mine, load);
  // Claude Desktop works on the same folder: re-read it every few seconds so its cabinets and DXF appear here
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) api.project(slug).then(setD).catch(() => {});
    }, 4000);
    return () => clearInterval(id);
  }, [slug]);
  const running = mine.find(isActive);

  if (err && !d) return <ErrorNote>{err}</ErrorNote>;
  if (!d) return <Loading />;
  const cabs = d.project.cabinets;

  const act = (label: string, p: Promise<{ text: string; project?: ProjectDetail }>) => {
    setBusy(label);
    setErr(null);
    p.then((r) => {
      setOut(r.text);
      if (r.project) setD(r.project);
    })
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(null));
  };
  /** One action over several cabinets, one after the other (SketchUp handles one command at a time). */
  const runAll = async (label: string, fn: (i: number) => Promise<{ text: string; project?: ProjectDetail }>, idx: number[]) => {
    setBusy(label);
    setErr(null);
    const lines: string[] = [];
    try {
      for (const i of idx) {
        const r = await fn(i);
        lines.push(r.text.split("\n")[0]);
        if (r.project) setD(r.project);
      }
      setOut(lines.join("\n"));
    } catch (e) {
      setOut(lines.join("\n") || null);
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const saveCabs = (next: Cabinet[]) =>
    api
      .patchProject(slug, { cabinets: next })
      .then((x) => (setD(x), setForm(null), setErr(null)))
      .catch((e) => setErr(errText(e)));

  return (
    <div className="mx-auto max-w-[1280px]">
      <Toolbar title={d.project.name} sub={[d.project.client, `${cabs.length} meuble${cabs.length > 1 ? "s" : ""}`, d.usage.runs ? `Claude : ${d.usage.runs} demande${d.usage.runs > 1 ? "s" : ""}, ${d.usage.cost_usd.toFixed(2)} $` : null].filter(Boolean).join(" · ")} back="#/">
        <Button small icon="folder" onClick={() => api.reveal(d.dir)}>
          Ouvrir le dossier
        </Button>
      </Toolbar>
      {err && (
        <div className="mb-[10px]">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <Pipeline
        d={d}
        busy={busy}
        onDrawAll={() => runAll("drawAll", (i) => api.draw(slug, i), cabs.map((c, i) => (c.drawn ? -1 : i)).filter((i) => i >= 0))}
        onDxfAll={() => runAll("dxfAll", (i) => api.dxf(slug, i), cabs.map((_, i) => i))}
      />
      <div className="grid grid-cols-1 gap-[10px]">
        <div className="space-y-[10px]">
          <ReleveCard slug={slug} jobs={mine} />
          {showKitchen ? (
            <KitchenBuilder key={mine.filter((j) => !isActive(j)).length} slug={slug} hasCabinets={cabs.length > 0} onSaved={(p, t) => (setD(p), setOut(t))} />
          ) : (
            <Card className="flex items-center justify-between px-5 py-3">
              <div className="text-[13px]">
                <span className="font-semibold">Plan de cuisine I / L / U</span>
                <span className="ml-2 text-ink-3">les modules de chaque mur, dans l'ordre : les positions se calculent seules</span>
              </div>
              <Button small variant="primary" onClick={() => setShowKitchen(true)} disabled={!!running}>
                Ouvrir le plan
              </Button>
            </Card>
          )}
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="text-[13px]">
                <span className="font-semibold">Vue 3D</span>
                <span className="ml-2 text-ink-3">la cuisine du plan, glissez pour tourner</span>
              </div>
              <Button small variant="ghost" onClick={() => setShow3d(!(show3d ?? cabs.length > 0))}>
                {show3d ?? cabs.length > 0 ? "Masquer" : "Afficher"}
              </Button>
            </div>
            {(show3d ?? cabs.length > 0) && (
              <div className="border-t border-line px-5 py-3">
                <Kitchen3D slug={slug} cabinets={cabs} version={d.project.updated} />
              </div>
            )}
          </Card>
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between px-5 pt-4 pb-2">
              <h2 className="text-[14px] font-semibold">Meubles</h2>
              <Button small variant="primary" icon="plus" onClick={() => setForm("new")} disabled={!!running}>
                Ajouter un meuble
              </Button>
            </div>
            {cabs.length === 0 ? (
              <div className="px-5 pb-5 text-[13px] text-ink-3">Aucun meuble. Ajoutez-en un, ou demandez à Claude (« une rangée de bas : évier 800, 2 tiroirs 600, four 600 »).</div>
            ) : (
              <div className="divide-y divide-line border-t border-line">
                {cabs.map((c, i) => {
                  const s = fullSpec(c.spec);
                  const word = s.fronts === "drawers" ? "tiroir" : "porte";
                  const fronts = s.fronts === "none" || !s.front_count ? "sans façade" : `${s.front_count} ${word}${s.front_count > 1 ? "s" : ""}`;
                  return (
                    <div key={c.spec.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5">
                      <div className="min-w-[180px] flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium">{c.spec.name}</span>
                          {c.drawn ? <Status tone="ok">Dessiné</Status> : <Status>À dessiner</Status>}
                        </div>
                        <div className="num text-[12px] text-ink-3">
                          {TYPE_LABEL[c.spec.type]} · {s.width} × {s.height} × {s.depth} mm · {fronts} · X {c.position.x} / Z {c.position.z}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button small onClick={() => act("draw", api.draw(slug, i))} disabled={!!busy || !!running}>
                          Dessiner
                        </Button>
                        <Button small onClick={() => act("dxf", api.dxf(slug, i))} disabled={!!busy}>
                          DXF
                        </Button>
                        <Button small variant="ghost" onClick={() => setForm(i)} disabled={!!running}>
                          Modifier
                        </Button>
                        <Button
                          small
                          variant="danger"
                          disabled={!!running}
                          onClick={() => confirm(`Retirer « ${c.spec.name} » de la liste ? (Le dessin SketchUp n'est pas effacé.)`) && saveCabs(cabs.filter((_, k) => k !== i))}
                        >
                          Retirer
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {busy && <div className="px-5 py-2 text-[12px] text-ink-3">{busy.startsWith("draw") ? "Dessin dans SketchUp…" : "Création des DXF…"}</div>}
            {out && (
              <div className="border-t border-line px-5 py-3">
                <div className="mb-1 flex items-center justify-between text-[11px] text-ink-4">
                  Résultat
                  <button type="button" className="text-ink-3 hover:text-ink" onClick={() => setOut(null)}>
                    Fermer
                  </button>
                </div>
                <pre className="tc max-h-[220px] overflow-auto text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{out}</pre>
              </div>
            )}
          </Card>
          <DossierCard title="Dossier de validation" label="Préparer le dossier de validation" make={() => api.validation(slug)}
            hint="récap client, plan, élévations, composition et page de signature, dans le dossier Validation" />
          <DossierCard title="GO PROD" label="Préparer le GO PROD" make={() => api.goProd(slug)}
            hint="débit, consommation, plans de montage et DXF des pièces, dans le dossier Production" />
          <CamSendCard slug={slug} />
          {form != null && (
            <CabinetForm
              key={String(form)}
              slug={slug}
              cabs={cabs}
              index={form === "new" ? null : form}
              onCancel={() => setForm(null)}
              onSave={(c) => saveCabs(form === "new" ? [...cabs, c] : cabs.map((x, k) => (k === form ? c : x)))}
            />
          )}
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between px-5 pt-4 pb-2">
              <h2 className="text-[14px] font-semibold">Fichiers DXF pour 2020</h2>
              <Button small variant="ghost" icon="refresh" onClick={load}>
                Actualiser
              </Button>
            </div>
            {d.files.length === 0 ? (
              <div className="px-5 pb-5 text-[13px] text-ink-3">Pas encore de DXF : cliquez « DXF » sur un meuble.</div>
            ) : (
              <div className="divide-y divide-line px-2 pb-2">
                {d.files.map((f) => (
                  <div key={f.path} className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{f.name}</span>
                      <span className="num text-[11.5px] text-ink-4">{when(f.modified)}</span>
                      <Button small variant="ghost" onClick={() => api.reveal(f.path)}>
                        Afficher
                      </Button>
                      {f.name.toLowerCase().endsWith(".dxf") && (
                        <Button small onClick={() => api.checkLayers(f.path).then((r) => setChecks((c) => ({ ...c, [f.path]: r }))).catch((e) => setErr(errText(e)))}>
                          Vérifier les calques
                        </Button>
                      )}
                    </div>
                    {checks[f.path] && <LayerVerdict r={checks[f.path]} />}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

      </div>
    </div>
  );
}
