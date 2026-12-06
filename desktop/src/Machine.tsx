import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, errText, type LibraryStatus, type Program, type Settings } from "./api";
import { Button, Card, ErrorNote, Loading, Status, Toolbar } from "./ui";

const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
const date = (s: string) => new Date(s).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function List({ title, sub, folder, items, err, action, onReload }: { title: string; sub: string; folder: string; items: Program[] | null; err: string | null; action?: (p: Program) => ReactNode; onReload: () => void }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-3 px-5 pt-4 pb-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          <div className="mt-0.5 truncate text-[12px] text-ink-3">{folder || sub}</div>
        </div>
        {folder && (
          <Button small variant="ghost" icon="folder" onClick={() => api.reveal(folder)}>
            Ouvrir
          </Button>
        )}
        <Button small variant="ghost" icon="refresh" onClick={onReload}>
          Actualiser
        </Button>
      </div>
      <div className="px-2 pb-2">
        {err ? (
          <div className="px-3 pb-3">
            <ErrorNote>{err}</ErrorNote>
          </div>
        ) : !items ? (
          <Loading />
        ) : items.length === 0 ? (
          <div className="px-3 pb-3 text-[13px] text-ink-3">Aucun programme .pgm.</div>
        ) : (
          <div className="divide-y divide-line">
            {items.map((p) => (
              <div key={p.name} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{p.name}</span>
                <span className="num text-[11.5px] text-ink-4">
                  {size(p.size)} · {date(p.modified)}
                </span>
                {action?.(p)}
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

/** The 2020 data (materials, construction rules) as last imported, and a check of the latest 2020 CAM jobs against it. */
function LibraryCard() {
  const [st, setSt] = useState<LibraryStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"refresh" | "check" | null>(null);
  const [out, setOut] = useState<string | null>(null);
  const load = useCallback(() => {
    api.libraryStatus().then((x) => (setSt(x), setErr(null))).catch((e) => setErr(errText(e)));
  }, []);
  useEffect(load, [load]);
  const run = (kind: "refresh" | "check", p: () => Promise<{ text: string }>) => {
    setBusy(kind);
    setErr(null);
    setOut(null);
    p()
      .then((r) => setOut(r.text))
      .catch((e) => setErr(errText(e)))
      .finally(() => {
        setBusy(null);
        load();
      });
  };
  return (
    <Card className="mt-[10px] overflow-hidden">
      <div className="flex flex-wrap items-start gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">Bibliothèque 2020</h2>
          <div className="mt-0.5 text-[12px] text-ink-3">
            {!st ? "…" : st.missing || !st.imported ? "Données 2020 jamais lues." : `Lue le ${new Date(st.imported).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`}
          </div>
        </div>
        <Button small onClick={() => run("refresh", api.libraryRefresh)} disabled={busy != null}>
          {busy === "refresh" ? "Lecture…" : "Relire les données 2020"}
        </Button>
        <Button small onClick={() => run("check", () => api.checkJobs())} disabled={busy != null}>
          {busy === "check" ? "Comparaison…" : "Comparer avec les derniers chantiers"}
        </Button>
      </div>
      {st?.stale && (
        <div className="px-5 pb-3">
          <Status tone="warn">{st.missing ? "La bibliothèque 2020 n'a jamais été lue : cliquez sur « Relire les données 2020 »." : `Les données 2020 ont changé depuis la dernière lecture${st.changed.length ? ` : ${st.changed.join(", ")}` : ""}.`}</Status>
        </div>
      )}
      {busy && <div className="px-5 pb-3 text-[12px] text-ink-3">Lecture des bases 2020 : cela peut prendre quelques minutes…</div>}
      {err && (
        <div className="px-5 pb-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {out && (
        <div className="border-t border-line px-5 py-3">
          <pre className="tc max-h-[320px] overflow-auto text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{out}</pre>
        </div>
      )}
    </Card>
  );
}

/** Machine: the programs 2020 CAM produced, and the CNC's folder. Sending COPIES a checked program; the operator
 *  still checks and starts it at the machine. */
export default function Machine() {
  const [s, setS] = useState<Settings | null>(null);
  const [cam, setCam] = useState<Program[] | null>(null);
  const [mach, setMach] = useState<Program[] | null>(null);
  const [camErr, setCamErr] = useState<string | null>(null);
  const [machErr, setMachErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  const load = useCallback(() => {
    api.settings().then((x) => {
      setS(x);
      setCam(null);
      setMach(null);
      if (x.cam_folder) api.programs(x.cam_folder).then((r) => (setCam(r), setCamErr(null))).catch((e) => setCamErr(errText(e)));
      else setCamErr("Choisissez le dossier où 2020 CAM enregistre les programmes, dans Réglages › Atelier.");
      if (x.machine_folder) api.programs().then((r) => (setMach(r), setMachErr(null))).catch((e) => setMachErr(errText(e)));
      else setMachErr("Choisissez le dossier partagé de la machine CNC, dans Réglages › Atelier.");
    });
  }, []);
  useEffect(load, [load]);

  const sep = s?.cam_folder?.includes("/") ? "/" : "\\";
  const send = (p: Program) => {
    if (!s) return;
    const path = `${s.cam_folder.replace(/[\\/]+$/, "")}${sep}${p.name}`;
    const exists = mach?.some((m) => m.name.toLowerCase() === p.name.toLowerCase());
    if (exists && !confirm(`${p.name} est déjà dans le dossier de la machine. Le remplacer ?`)) return;
    if (!exists && !confirm(`Copier ${p.name} vers la machine ?\n\nIl doit avoir été vérifié dans 2020 CAM par le programmeur.`)) return;
    setSending(p.name);
    api
      .send(path, !!exists)
      .then((r) => setMsg({ ok: true, text: r.text }))
      .catch((e) => setMsg({ ok: false, text: errText(e) }))
      .finally(() => {
        setSending(null);
        load();
      });
  };

  return (
    <div className="mx-auto max-w-[1100px]">
      <Toolbar title="Machine" sub="Copie des programmes vérifiés vers la CNC. L'opérateur contrôle et démarre la machine à son pupitre.">
        <Button small icon="gear" onClick={() => (location.hash = "#/settings")}>
          Dossiers
        </Button>
      </Toolbar>
      {msg && (
        <div className="mb-[10px]">
          {msg.ok ? (
            <Card className="px-4 py-3">
              <Status tone="ok">{msg.text}</Status>
            </Card>
          ) : (
            <ErrorNote>{msg.text}</ErrorNote>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 gap-[10px] min-[1200px]:grid-cols-2">
        <List
          title="Programmes 2020 CAM"
          sub="dossier non réglé"
          folder={s?.cam_folder ?? ""}
          items={cam}
          err={camErr}
          onReload={load}
          action={(p) => (
            <Button small variant="primary" onClick={() => send(p)} disabled={!s?.machine_folder || sending != null}>
              {sending === p.name ? "Envoi…" : "Envoyer"}
            </Button>
          )}
        />
        <List title="Dossier de la machine" sub="dossier non réglé" folder={s?.machine_folder ?? ""} items={mach} err={machErr} onReload={load} />
      </div>
      <LibraryCard />
      <p className="mt-3 px-1 text-[12px] text-ink-4">Chaque envoi est noté dans envois-machine.log (dossier Sorties). Un programme n'est jamais modifié, seulement copié.</p>
    </div>
  );
}
