import { useCallback, useEffect, useState } from "react";
import { api, errText, type EnvCheck } from "./api";
import { BrandMark, PRODUCT_NAME } from "./brand";
import { useDevMode } from "./devmode";
import { isActive, useJobs, useOnJobEnd } from "./Jobs";
import { Button, Card, ErrorNote, Loading, Status } from "./ui";

/** What this PC has in place: Claude, the connector, SketchUp and the workshop folders.
 *  Full screen when something required is missing; `embedded` inside Settings. */
export default function Setup({ onDone, embedded }: { onDone?: () => void; embedded?: boolean }) {
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dev] = useDevMode();
  const jobs = useJobs("-");
  const running = jobs.some((j) => j.kind === "setup" && isActive(j));
  const load = useCallback(() => api.environment().then(setEnv).catch((e) => setErr(errText(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  useOnJobEnd(jobs, load);

  const setup = () => api.setup().then(load).catch((e) => setErr(errText(e)));
  const lastSetup = jobs.find((j) => j.kind === "setup");

  const list = env ? (
    <div className="divide-y divide-line">
      {env.items.map((i) => (
        <div key={i.id} className="flex items-start gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{i.label}</div>
            {!i.ok && i.fix && <div className="mt-0.5 text-[12px] text-ink-3">{i.fix}</div>}
            {dev && <div className="mt-0.5 font-mono text-[11px] break-all text-ink-4">{i.detail}</div>}
          </div>
          <Status tone={i.ok ? "ok" : i.required ? "bad" : "warn"}>{i.ok ? "Prêt" : i.required ? "Requis" : "Pas encore"}</Status>
        </div>
      ))}
    </div>
  ) : (
    <Loading>Vérification…</Loading>
  );

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button small icon="download" onClick={setup} disabled={running}>
        {running ? "Installation…" : "Installer le plugin SketchUp"}
      </Button>
      <Button small variant="ghost" icon="refresh" onClick={load}>
        Vérifier à nouveau
      </Button>
      {lastSetup?.status === "failed" && <span className="text-[12px] text-bad">{lastSetup.error}</span>}
      {lastSetup?.status === "done" && <span className="text-[12px] text-ok">Plugin installé. Redémarrez SketchUp.</span>}
    </div>
  );

  if (embedded)
    return (
      <div className="space-y-3">
        {err && <ErrorNote>{err}</ErrorNote>}
        {list}
        {actions}
      </div>
    );

  return (
    <div className="mx-auto max-w-[640px] px-6 py-10">
      <div className="mb-6 flex items-center gap-3">
        <BrandMark size={40} tile />
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">Bienvenue dans {PRODUCT_NAME}</h1>
          <div className="text-[13px] text-ink-3">Quelques éléments à mettre en place sur ce poste.</div>
        </div>
      </div>
      {err && <ErrorNote>{err}</ErrorNote>}
      <Card className="p-2">{list}</Card>
      <div className="mt-4">{actions}</div>
      <div className="mt-6 flex items-center gap-2">
        <Button variant="primary" onClick={() => (location.hash = "#/settings")}>
          Ouvrir les réglages
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Continuer quand même
        </Button>
      </div>
    </div>
  );
}
