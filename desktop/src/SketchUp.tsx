import { useCallback, useEffect, useState } from "react";
import { api, errText, TYPE_LABEL, type EnvItem, type SketchupCabinet } from "./api";
import { Button, Card, Empty, ErrorNote, Loading, Status, Toolbar } from "./ui";

/** SketchUp on its own: is it linked, what the open model holds, and how to fix the link. */
export default function SketchUp() {
  const [items, setItems] = useState<EnvItem[] | null>(null);
  const [cabs, setCabs] = useState<SketchupCabinet[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const load = useCallback(() => {
    setErr(null);
    api.environment().then((e) => {
      const ids = ["sketchup", "plugin", "link"];
      const mine = e.items.filter((i) => ids.includes(i.id));
      setItems(mine);
      if (mine.find((i) => i.id === "link")?.ok)
        api
          .sketchupCabinets()
          .then((r) => setCabs(Array.isArray(r) ? r : []))
          .catch((x) => setErr(errText(x)));
      else setCabs(null);
    });
  }, []);
  useEffect(load, [load]);
  const linked = items?.find((i) => i.id === "link")?.ok;

  return (
    <div className="mx-auto max-w-[900px]">
      <Toolbar title="SketchUp" sub="La liaison entre Atet Studio et SketchUp, et les meubles du modèle ouvert.">
        <Button small variant="ghost" icon="refresh" onClick={load}>
          Actualiser
        </Button>
      </Toolbar>
      {err && <ErrorNote>{err}</ErrorNote>}
      <Card className="p-2">
        {!items ? (
          <Loading />
        ) : (
          <div className="divide-y divide-line">
            {items.map((i) => (
              <div key={i.id} className="flex items-start gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">{i.label}</div>
                  <div className="text-[12px] text-ink-3">{i.ok ? i.detail : i.fix}</div>
                </div>
                <Status tone={i.ok ? "ok" : "warn"}>{i.ok ? "Prêt" : "Pas encore"}</Status>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2 px-3 pt-1 pb-2">
          <Button
            small
            icon="download"
            disabled={installing}
            onClick={() => {
              setInstalling(true);
              api
                .setup()
                .then(() => setTimeout(load, 1500))
                .catch((e) => setErr(errText(e)))
                .finally(() => setInstalling(false));
            }}
          >
            Installer / réparer le plugin
          </Button>
        </div>
      </Card>
      <Card className="mt-[10px] overflow-hidden">
        <div className="px-5 pt-4 pb-2 text-[14px] font-semibold">Meubles dans le modèle ouvert</div>
        {!linked ? (
          <div className="px-5 pb-5 text-[13px] text-ink-3">Ouvrez SketchUp. Si la liaison reste rouge : menu Extensions › Atet Connect › Démarrer la liaison Claude.</div>
        ) : !cabs ? (
          <Loading />
        ) : cabs.length === 0 ? (
          <div className="p-4">
            <Empty title="Aucun meuble Atet dans ce modèle" icon="grid">
              Dessinez depuis un projet (bouton « Dessiner » ou « Tout dessiner »), ou demandez à Claude.
            </Empty>
          </div>
        ) : (
          <div className="divide-y divide-line border-t border-line">
            {cabs.map((c) => (
              <div key={c.name} className="flex items-center gap-3 px-5 py-2.5 text-[12.5px]">
                <span className="min-w-0 flex-1 font-medium">{c.name}</span>
                <span className="num text-ink-3">
                  {TYPE_LABEL[c.spec?.type] ?? c.spec?.type} · {c.spec?.width} × {c.spec?.height} × {c.spec?.depth} mm
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
