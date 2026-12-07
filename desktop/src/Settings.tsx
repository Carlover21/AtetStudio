import { useEffect, useState, type ReactNode } from "react";
import { api, errText, type AppInfo, type Atelier, type Settings as SettingsT, type UpdateInfo, type UpdateStatus } from "./api";
import { PRODUCT_NAME } from "./brand";
import { useDevMode } from "./devmode";
import Setup from "./Setup";
import { Button, Card, cx, ErrorNote, field, Status, Toggle, Toolbar } from "./ui";

/** One group of settings: a rounded section with a title and rows. */
function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-4 pb-2">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {sub && <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{sub}</div>}
      </div>
      <div className="px-2 pb-2">{children}</div>
    </Card>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[240px_1fr] items-start gap-4 border-b border-line px-3 py-3 last:border-b-0">
      <div>
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-[12px] leading-snug text-ink-3">{hint}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const input = field;
const MODELS = [
  { id: "", label: "Par défaut (recommandé)" },
  { id: "opus", label: "Opus — meilleure qualité" },
  { id: "sonnet", label: "Sonnet — plus rapide, moins cher" },
  { id: "haiku", label: "Haiku — le plus rapide" },
];
const EFFORTS = [
  { id: "", label: "Par défaut" },
  { id: "low", label: "Faible — rapide" },
  { id: "medium", label: "Moyen" },
  { id: "high", label: "Élevé — plus soigné" },
  { id: "xhigh", label: "Très élevé" },
  { id: "max", label: "Maximum — le plus lent et le plus cher" },
];
const TAG_LABEL: Record<string, string> = {
  side: "Côtés",
  bottom: "Bas",
  top: "Haut",
  back: "Fond",
  shelf: "Étagères",
  door: "Portes",
  drawer_front: "Façades de tiroir",
  plinth: "Plinthes",
};

function FolderRow({ label, hint, value, onSave }: { label: string; hint: string; value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <Row label={label} hint={hint}>
      <div className="flex flex-wrap items-center gap-2">
        <input className={cx(input, "min-w-[300px] flex-1")} value={v} placeholder="\\PC-MACHINE\Programmes" onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v.trim())} />
        <Button small icon="folder" onClick={() => api.pick("folder", v).then((p) => p && (setV(p), onSave(p)))}>
          Choisir…
        </Button>
        {value && (
          <Button small variant="ghost" onClick={() => api.reveal(value).catch(() => {})}>
            Ouvrir
          </Button>
        )}
      </div>
    </Row>
  );
}

const LAYER_ROWS: [keyof Atelier["cadLayers"], string, string][] = [
  ["contour", "Calque des contours", "Contour des panneaux (détourage)."],
  ["drill_v", "Perçage vertical", "Tourillons, taquets, cuvettes de charnière : cercles au diamètre du trou, profondeur en épaisseur DXF."],
  ["drill_v_through", "Perçage vertical débouchant", "Trous de vis qui traversent le côté."],
  ["drill_h", "Perçage horizontal", "Perçages dans les chants (vis et tourillons des bas et hauts)."],
  ["label", "Calque des textes", "Nom et dimensions de chaque panneau."],
];

function AtelierLayers({ at, save }: { at: Atelier; save: (p: Partial<Atelier>) => void }) {
  const [allowed, setAllowed] = useState(at.allowedCadLayers.join("\n"));
  useEffect(() => setAllowed(at.allowedCadLayers.join("\n")), [at.allowedCadLayers]);
  return (
    <>
      {LAYER_ROWS.map(([k, label, hint]) => (
        <Row key={k} label={label} hint={hint}>
          <input className={cx(input, "w-[300px] font-mono")} defaultValue={at.cadLayers[k]} onBlur={(e) => e.target.value.trim() !== at.cadLayers[k] && save({ cadLayers: { ...at.cadLayers, [k]: e.target.value } })} />
        </Row>
      ))}
      <Row label="Calques autorisés" hint="Un par ligne. Tout autre calque dans un DXF est signalé avant 2020 CAM (perçages, rainures… à ajouter ici).">
        <textarea className={cx(input, "h-[120px] w-[320px] font-mono")} value={allowed} onChange={(e) => setAllowed(e.target.value)} />
        <div className="mt-2">
          <Button
            small
            onClick={() =>
              save({
                allowedCadLayers: allowed
                  .split(/\r?\n/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
            disabled={allowed === at.allowedCadLayers.join("\n")}
          >
            Enregistrer la liste
          </Button>
        </div>
      </Row>
      <Row label="Balises SketchUp" hint="Chaque type de panneau est rangé sous sa balise dans SketchUp.">
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(at.sketchupTags).map(([k, v]) => (
            <label key={k} className="flex items-center gap-2 text-[12px] text-ink-3">
              <span className="w-[110px] shrink-0">{TAG_LABEL[k] ?? k}</span>
              <input className={cx(input, "min-w-0 flex-1 font-mono")} defaultValue={v} onBlur={(e) => e.target.value.trim() !== v && save({ sketchupTags: { ...at.sketchupTags, [k]: e.target.value } })} />
            </label>
          ))}
        </div>
      </Row>
    </>
  );
}

/** Auto-detect: finds SketchUp, AutoCAD, 2020 CAM and Base CAD on this PC and fills the folders still empty. */
function DetectRow({ s, onDone }: { s: SettingsT; onDone: (x: SettingsT) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const d = s.detected;
  const names = (l: { name?: string; folder?: string }[] | undefined) => (l?.length ? l.map((x) => x.name ?? x.folder).join(", ") : "introuvable");
  const run = () => {
    setBusy(true);
    setMsg(null);
    api
      .detect()
      .then((r) => {
        const n = Object.keys(r.applied).length;
        setMsg({ ok: true, text: n ? `${n} dossier(s) réglé(s) automatiquement.` : "Rien à changer : les dossiers réglés sont toujours valides." });
        return api.settings().then(onDone);
      })
      .catch((e) => setMsg({ ok: false, text: errText(e) }))
      .finally(() => setBusy(false));
  };
  return (
    <Row label="Logiciels détectés" hint="Cherché au démarrage sur ce PC (Bureau, OneDrive, Program Files, disques). Ne remplace jamais un dossier choisi qui existe.">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {d ? (
          <div className="text-[12.5px] leading-[1.6] text-ink-2">
            <div>SketchUp : {names(d.sketchup)}</div>
            <div>AutoCAD : {names(d.autocad)}</div>
            <div>2020 CAM : {names(d.cam2020)}</div>
            <div>Base CAD : {names(d.basecad)}</div>
            <div>Programmes .pgm : {d.programs ? `${d.programs.folder} (${d.programs.count})` : "aucun pour l'instant"}</div>
          </div>
        ) : (
          <div className="text-[12.5px] text-ink-3">Pas encore cherché.</div>
        )}
        <div className="flex items-center gap-2">
          <Button small icon="refresh" onClick={run} disabled={busy}>
            {busy ? "Recherche…" : "Détecter les logiciels"}
          </Button>
          {msg && (msg.ok ? <Status tone="ok">{msg.text}</Status> : <span className="text-[12px] text-red-600">{msg.text}</span>)}
        </div>
      </div>
    </Row>
  );
}

const mb = (n: number) => `${(n / 1048576).toFixed(0)} Mo`;

/** Updates: the latest GitHub release of the update repo, and the download that installs it once the app is closed. */
function UpdateRows({ s, onSaved }: { s: SettingsT; onSaved: (x: SettingsT) => void }) {
  const [u, setU] = useState<UpdateInfo | null>(null);
  const [st, setSt] = useState<UpdateStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repo, setRepo] = useState(s.update_repo);
  const check = (force: boolean) => {
    setBusy(true);
    setErr(null);
    api.updateCheck(force).then(setU).catch((e) => setErr(errText(e))).finally(() => setBusy(false));
  };
  useEffect(() => {
    check(false);
    api.updateStatus().then((x) => x.state !== "idle" && setSt(x)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // follow the download
  useEffect(() => {
    if (st?.state !== "downloading") return;
    const id = setInterval(() => api.updateStatus().then(setSt).catch(() => {}), 1000);
    return () => clearInterval(id);
  }, [st?.state]);
  const install = () => {
    setErr(null);
    api.updateStart().then(setSt).catch((e) => setErr(errText(e)));
  };
  const saveRepo = () =>
    api.saveSettings({ update_repo: repo.trim() }).then((x) => (onSaved(x), check(true))).catch((e) => setErr(errText(e)));

  return (
    <>
      <Row label="Mises à jour" hint="Les nouvelles versions publiées sur GitHub. Vos projets et réglages sont conservés.">
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-[12.5px]">
          {u && !u.newer && !u.message && <Status tone="ok">Atet Studio est à jour (v{u.current}).</Status>}
          {u?.message && <div className="text-ink-3">{u.message}</div>}
          {u?.newer && (
            <div className="space-y-1.5">
              <div>
                <span className="font-semibold">Version {u.latest} disponible</span>
                <span className="ml-2 text-ink-3">vous avez la {u.current}{u.asset ? ` · ${mb(u.asset.size)}` : ""}</span>
              </div>
              {u.notes && <pre className="tc max-h-[160px] overflow-auto rounded-[8px] bg-well p-2.5 text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2">{u.notes}</pre>}
              {!u.can_install && <div className="text-ink-3">Mode développement : la mise à jour s'installe seulement dans l'application installée.</div>}
            </div>
          )}
          {st?.state === "downloading" && (
            <div className="space-y-1">
              <div className="text-ink-2">Téléchargement de la {st.version}… {st.total ? `${Math.floor((100 * st.done) / st.total)} %` : mb(st.done)}</div>
              <div className="h-[6px] overflow-hidden rounded-full bg-well"><div className="h-full bg-accent" style={{ width: `${st.total ? (100 * st.done) / st.total : 0}%` }} /></div>
            </div>
          )}
          {st?.state === "ready" && (
            <Status tone="ok">La {st.version} est prête : fermez Atet Studio, elle s'installe et l'application se rouvre toute seule (environ 1 minute).</Status>
          )}
          {st?.state === "error" && <span className="text-[12px] text-red-600">Mise à jour impossible : {st.error}</span>}
          {err && <span className="text-[12px] text-red-600">{err}</span>}
          <div className="flex items-center gap-2">
            {u?.newer && u.can_install && u.asset && st?.state !== "ready" && (
              <Button small variant="primary" onClick={install} disabled={st?.state === "downloading"}>
                {st?.state === "downloading" ? "Téléchargement…" : `Installer la ${u.latest}`}
              </Button>
            )}
            <Button small icon="refresh" onClick={() => check(true)} disabled={busy}>
              {busy ? "Recherche…" : "Rechercher les mises à jour"}
            </Button>
          </div>
        </div>
      </Row>
      <Row label="Source des mises à jour" hint="Le dépôt GitHub dont les « Releases » portent l'installateur AtetStudio-Setup-<version>.exe.">
        <div className="flex items-center gap-2">
          <input className={cx(field, "w-[300px] font-mono text-[12px]")} value={repo} onChange={(e) => setRepo(e.target.value)} />
          {repo.trim() !== s.update_repo && <Button small onClick={saveRepo}>Enregistrer</Button>}
        </div>
      </Row>
    </>
  );
}

export default function Settings({ info, reloadApp }: { info: AppInfo; reloadApp: () => void }) {
  const [s, setS] = useState<SettingsT | null>(null);
  const [at, setAt] = useState<Atelier | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [dev, setDev] = useDevMode();
  useEffect(() => {
    api.settings().then(setS).catch((e) => setErr(errText(e)));
    api.atelier().then(setAt).catch((e) => setErr(errText(e)));
  }, []);
  const flash = (what: string) => {
    setSaved(what);
    setErr(null);
    setTimeout(() => setSaved(null), 1500);
  };
  const save = (patch: Partial<SettingsT>, what?: string) =>
    api
      .saveSettings(patch as any)
      .then((x) => {
        setS(x);
        flash(what ?? Object.keys(patch).join(", "));
        reloadApp();
      })
      .catch((e) => setErr(errText(e)));
  const saveAt = (patch: Partial<Atelier>) =>
    api
      .saveAtelier(patch)
      .then((x) => (setAt(x), flash("les calques")))
      .catch((e) => setErr(errText(e)));
  if (!s) return <div className="p-2 text-ink-3">Chargement…</div>;
  const knownModel = MODELS.some((m) => m.id === (s.model ?? ""));
  const claudeReady = s.runner === "desktop" ? true : s.runner === "sdk" ? s.has_api_key : !!info.tools.claude;

  return (
    <div className="mx-auto max-w-[980px]">
      <Toolbar title="Réglages" sub="Comment Claude travaille, les dossiers et les calques de l'atelier.">
        {saved && <Status tone="ok">Enregistré : {saved}</Status>}
      </Toolbar>
      {err && (
        <div className="mb-[10px]">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <div className="space-y-[10px]">
        <Section title="Claude" sub="Claude dessine les meubles, prépare les DXF et vérifie les calques. Chaque demande est facturée au compte choisi ici.">
          <Row label="Compte utilisé" hint="Quel compte Claude fait le travail.">
            <label className="flex items-start gap-2.5 py-1">
              <input type="radio" className="mt-1" checked={s.runner === "desktop"} onChange={() => save({ runner: "desktop" }, "le compte")} />
              <span>
                <span className="font-medium">Claude Desktop (abonnement)</span> <span className="text-[12px] text-ink-4">recommandé</span>
                <span className="block text-[12px] text-ink-3">La conversation se fait dans Claude Desktop avec l'extension Atet Connect. Aucune clé API ; les résultats apparaissent ici.</span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 py-1">
              <input type="radio" className="mt-1" checked={s.runner === "sdk"} onChange={() => save({ runner: "sdk" }, "le compte")} />
              <span>
                <span className="font-medium">Clé API Anthropic</span> <span className="text-[12px] text-ink-4">chat dans Atet Studio</span>
                <span className="block text-[12px] text-ink-3">Le compte Anthropic de l'atelier, facturé à l'usage. Fonctionne sur tous les postes.</span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 py-1">
              <input type="radio" className="mt-1" checked={s.runner === "cli"} onChange={() => save({ runner: "cli" }, "le compte")} />
              <span>
                <span className="font-medium">Connexion Claude Code de ce PC</span>
                {!info.tools.claude && <span className="ml-2 text-[12px] text-warn">Claude Code introuvable</span>}
                <span className="block text-[12px] text-ink-3">Claude Code installé et connecté sur cet ordinateur. Pour les essais du développeur uniquement.</span>
              </span>
            </label>
          </Row>
          <Row label="Clé API Anthropic" hint="Chiffrée sur cet ordinateur et jamais réaffichée. À créer sur console.anthropic.com.">
            <div className="flex flex-wrap items-center gap-2">
              <Status tone={s.has_api_key ? "ok" : s.runner === "sdk" ? "warn" : "neutral"}>{s.has_api_key ? (s.api_key_source === "env" ? "Clé définie sur ce PC" : "Clé enregistrée") : "Pas de clé"}</Status>
              <input type="password" placeholder={s.has_api_key ? "Collez une nouvelle clé pour la remplacer" : "sk-ant-…"} value={key} onChange={(e) => setKey(e.target.value)} className={cx(input, "w-[320px]")} aria-label="Clé API Anthropic" />
              <Button
                small
                onClick={() =>
                  api
                    .setApiKey(key.trim())
                    .then((x) => {
                      setS(x);
                      setKey("");
                      flash("la clé API");
                      reloadApp();
                    })
                    .catch((e) => setErr(errText(e)))
                }
                disabled={!key.trim()}
              >
                {s.has_api_key ? "Remplacer" : "Enregistrer"}
              </Button>
              {s.api_key_source === "settings" && (
                <Button small variant="danger" onClick={() => api.setApiKey("").then((x) => (setS(x), reloadApp())).catch((e) => setErr(errText(e)))}>
                  Supprimer
                </Button>
              )}
            </div>
            {!claudeReady && <div className="mt-1.5 text-[12px] text-warn">{s.runner === "sdk" ? "Aucune demande à Claude n'est possible sans clé." : "Claude Code n'est pas installé : choisissez la clé API."}</div>}
          </Row>
          <Row label="Modèle" hint="Le modèle Claude utilisé. Le choix par défaut suit le meilleur modèle actuel.">
            <div className="flex flex-wrap items-center gap-2">
              <select className={input} value={knownModel ? (s.model ?? "") : "custom"} onChange={(e) => save({ model: e.target.value === "custom" ? (s.model ?? "") : e.target.value || null }, "le modèle")}>
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value="custom">Autre (nom du modèle)</option>
              </select>
              {!knownModel && <input className={cx(input, "w-[240px]")} placeholder="nom du modèle" defaultValue={s.model ?? ""} onBlur={(e) => save({ model: e.target.value.trim() || null }, "le modèle")} aria-label="Nom du modèle" />}
            </div>
          </Row>
          <Row label="Réflexion" hint="Plus élevé = plus soigné, plus lent et plus cher.">
            <select className={input} value={s.effort ?? ""} onChange={(e) => save({ effort: (e.target.value || null) as any }, "la réflexion")}>
              {EFFORTS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Plafond par demande" hint="Une demande s'arrête à ce montant (clé API).">
            <label className="flex items-center gap-1.5">
              <input type="number" step="0.5" min={0.1} max={50} className={cx(input, "num w-[100px]")} defaultValue={s.max_budget_usd} onBlur={(e) => save({ max_budget_usd: Number(e.target.value) }, "le plafond")} aria-label="Plafond par demande en dollars" />$
            </label>
          </Row>
          <Row label="Étapes maximum par demande" hint="À augmenter seulement si les demandes s'arrêtent trop tôt.">
            <input type="number" min={5} max={300} className={cx(input, "num w-[100px]")} defaultValue={s.max_turns} onBlur={(e) => save({ max_turns: Number(e.target.value) }, "les étapes")} aria-label="Étapes maximum" />
          </Row>
        </Section>

        <Section title="Atelier" sub="Les dossiers de 2020 CAM et de la machine, et la liaison avec SketchUp.">
          <DetectRow s={s} onDone={setS} />
          <FolderRow label="Dossier 2020 CAM" hint="Le dossier de 2020 CAM (2020Cam.exe, Backup). Sert à lire la bibliothèque et les derniers chantiers." value={s.cam2020_folder} onSave={(v) => save({ cam2020_folder: v }, "le dossier 2020 CAM")} />
          <FolderRow label="Dossier Base CAD" hint="Le dossier de Base CAD (Bibliothèque, Exports)." value={s.basecad_folder} onSave={(v) => save({ basecad_folder: v }, "le dossier Base CAD")} />
          <FolderRow label="Programmes 2020 CAM" hint="Le dossier où 2020 CAM enregistre les .pgm. Seuls ces fichiers peuvent partir vers la machine." value={s.cam_folder} onSave={(v) => save({ cam_folder: v }, "le dossier des programmes")} />
          <FolderRow label="Exports Base CAD (2020 CAM)" hint="Le dossier Exports de Base CAD, d'où 2020 CAM importe les listes de débit et les DXF. Vide = Bureau\Base CAD V7\Exports." value={s.cad_export_folder} onSave={(v) => save({ cad_export_folder: v }, "le dossier Exports")} />
          <FolderRow label="Dossier de la machine CNC" hint="Le dossier partagé du PC de la machine." value={s.machine_folder} onSave={(v) => save({ machine_folder: v }, "le dossier machine")} />
          <Row label="Port SketchUp" hint="À changer seulement si un autre logiciel utilise le port 9876.">
            <input type="number" min={1024} max={65535} className={cx(input, "num w-[100px]")} defaultValue={s.sketchup_port} onBlur={(e) => save({ sketchup_port: Number(e.target.value) }, "le port")} aria-label="Port SketchUp" />
          </Row>
          <Row label="Dossier des projets">
            <Button small icon="folder" onClick={() => api.reveal(info.workspace)}>
              Ouvrir dans l'Explorateur
            </Button>
          </Row>
        </Section>

        <Section title="Calques et balises" sub="Les noms utilisés par l'atelier. Partagés avec le connecteur Claude Desktop s'il est installé.">
          {at ? <AtelierLayers at={at} save={saveAt} /> : <div className="p-3 text-ink-3">Chargement…</div>}
        </Section>

        <Section title="Application">
          <Row label="Version">
            <span className="num text-[13px]">
              {PRODUCT_NAME} v{info.version}
            </span>
            {info.mode === "dev" && <span className="ml-2 text-[12px] text-ink-4">développement</span>}
          </Row>
          {s && <UpdateRows s={s} onSaved={setS} />}
          <Row label="Mode développeur" hint="Affiche les chemins de fichiers et les détails techniques.">
            <Toggle on={dev} onChange={setDev} label="Mode développeur" />
          </Row>
          {dev && (
            <Row label="Emplacements">
              <div className="space-y-0.5 font-mono text-[11.5px] break-all text-ink-3">
                <div>projets {info.workspace}</div>
                <div>données {info.data}</div>
                <div>connecteur {info.tools.connector}</div>
                <div>node {info.tools.node ?? "—"}</div>
                <div>claude {info.tools.claude ?? "—"}</div>
              </div>
            </Row>
          )}
          <Row label="État du poste" hint="Ce qui est en place sur cet ordinateur.">
            <Setup embedded />
          </Row>
        </Section>
      </div>
    </div>
  );
}
