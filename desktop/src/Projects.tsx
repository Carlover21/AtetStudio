import { useCallback, useEffect, useState } from "react";
import { api, errText, when, type Job, type ProjectCard } from "./api";
import { tintFor } from "./brand";
import { Icon } from "./icons";
import { ActivityPanel, useOnJobEnd } from "./Jobs";
import { Button, Card, Empty, ErrorNote, field, Search, Toolbar } from "./ui";

/** The projects screen: every kitchen project, a form for a new one, and what Claude is doing. */
export default function Projects({ jobs, openJob }: { jobs: Job[]; openJob: (id: number) => void }) {
  const [list, setList] = useState<ProjectCard[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", client: "", notes: "" });
  const load = useCallback(() => api.projects().then(setList).catch((e) => setErr(errText(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  useOnJobEnd(jobs, load);

  const create = () =>
    api
      .createProject(form)
      .then((p) => (location.hash = `#/p/${p.slug}`))
      .catch((e) => setErr(errText(e)));

  const shown = (list ?? []).filter((p) => !find || `${p.name} ${p.client}`.toLowerCase().includes(find.toLowerCase()));

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-[10px] min-[1100px]:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-h-0 overflow-auto">
        <Toolbar title="Projets" sub="Une cuisine par projet : ses meubles, ses fichiers DXF et les demandes à Claude.">
          <Search value={find} onChange={setFind} placeholder="Rechercher" />
          <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
            Nouveau projet
          </Button>
        </Toolbar>
        {err && <ErrorNote>{err}</ErrorNote>}
        {creating && (
          <Card className="mb-[10px] p-4">
            <div className="mb-3 text-[14px] font-semibold">Nouveau projet</div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-[12px] text-ink-3">
                Nom du projet
                <input autoFocus className={`${field} mt-1 w-full`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Cuisine Benali" />
              </label>
              <label className="text-[12px] text-ink-3">
                Client
                <input className={`${field} mt-1 w-full`} value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })} placeholder="M. Benali, Tlemcen" />
              </label>
              <label className="col-span-2 text-[12px] text-ink-3">
                Notes (dimensions de la pièce, finitions, délais…)
                <textarea className={`${field} mt-1 h-[70px] w-full`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </label>
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="primary" onClick={create} disabled={!form.name.trim()}>
                Créer
              </Button>
              <Button variant="ghost" onClick={() => setCreating(false)}>
                Annuler
              </Button>
            </div>
          </Card>
        )}
        {list && list.length === 0 && !creating && (
          <Empty title="Aucun projet pour l'instant" icon="grid">
            Créez un projet pour chaque cuisine. Vous y ajoutez les meubles à la main ou en demandant à Claude, puis vous les dessinez dans SketchUp et préparez les DXF pour 2020.
          </Empty>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-[10px]">
          {shown.map((p) => (
            <a key={p.slug} href={`#/p/${p.slug}`} className="press overflow-hidden rounded-[22px] border border-line bg-surface hover:border-white/20">
              <div className="grid h-[90px] place-items-center" style={{ background: tintFor(p.slug).bg }}>
                <Icon name="grid" size={28} className="text-white/70" />
              </div>
              <div className="px-4 py-3">
                <div className="truncate text-[14px] font-semibold">{p.name}</div>
                <div className="truncate text-[12px] text-ink-3">{p.client || "—"}</div>
                <div className="num mt-2 text-[12px] text-ink-2">
                  {p.error ? <span className="text-bad">projet.json illisible</span> : `${p.cabinets} meuble${p.cabinets > 1 ? "s" : ""} · ${p.drawn} dessiné${p.drawn > 1 ? "s" : ""}`}
                </div>
                <div className="num text-[11.5px] text-ink-4">{p.updated ? when(p.updated) : ""}</div>
              </div>
            </a>
          ))}
        </div>
      </div>
      <ActivityPanel jobs={jobs} openJob={openJob} className="min-h-0" />
    </div>
  );
}
