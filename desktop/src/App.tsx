import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, errText, type AppInfo, type EnvCheck, type Job, type ProjectCard, type UpdateInfo } from "./api";
import { BrandMark, PRODUCT_NAME, tintFor } from "./brand";
import { Icon, type IconName } from "./icons";
import { isActive, JobsPage, useJobs, useOnJobEnd } from "./Jobs";
import Layers from "./Layers";
import Machine from "./Machine";
import Project from "./Project";
import Projects from "./Projects";
import Settings from "./Settings";
import SketchUp from "./SketchUp";
import Setup from "./Setup";
import { Button, cx, ErrorNote, Loading, Status } from "./ui";

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the choice lasts for this session only */
    }
  },
};

function useHash() {
  const [hash, setHash] = useState(location.hash.replace(/^#/, "") || "/");
  useEffect(() => {
    const on = () => setHash(location.hash.replace(/^#/, "") || "/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

const NAV: { href: string; label: string; match: (p: string[]) => boolean; icon: IconName }[] = [
  { href: "#/", label: "Projets", match: (p) => p.length === 0 || p[0] === "p", icon: "grid" },
  { href: "#/sketchup", label: "SketchUp", match: (p) => p[0] === "sketchup", icon: "edit" },
  { href: "#/calques", label: "2020 CAD", match: (p) => p[0] === "calques", icon: "list" },
  { href: "#/machine", label: "Machine CNC", match: (p) => p[0] === "machine", icon: "upload" },
  { href: "#/jobs", label: "Tâches", match: (p) => p[0] === "jobs", icon: "render" },
  { href: "#/settings", label: "Réglages", match: (p) => p[0] === "settings" || p[0] === "setup", icon: "gear" },
];

function NavItem({ href, icon, label, on, count }: { href: string; icon: IconName; label: string; on: boolean; count?: number }) {
  return (
    <a
      href={href}
      aria-current={on ? "page" : undefined}
      className={cx("press flex h-[36px] items-center gap-2.5 rounded-[12px] px-3 text-[13px] font-medium", on ? "glass-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink")}
    >
      <Icon name={icon} size={16} className={cx("shrink-0", on ? "text-ink" : "text-ink-3")} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && count > 0 && <span className="num text-[12px] text-ink-3">{count}</span>}
    </a>
  );
}

/** The sidebar: the name, the five places, recent projects, the engine's state. */
function Sidebar({ parts, jobs, info }: { parts: string[]; jobs: Job[]; info: AppInfo }) {
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [upd, setUpd] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    api.updateCheck().then(setUpd).catch(() => {}); // offline or no release: no notice
  }, []);
  const load = useCallback(() => {
    api.projects().then(setProjects).catch(() => {});
  }, []);
  const key = parts.slice(0, 2).join("/");
  useEffect(load, [load, key]);
  useOnJobEnd(jobs, load);
  const busy = new Set(jobs.filter(isActive).map((j) => j.slug));
  const running = jobs.filter(isActive).length;
  const recent = projects.filter((p) => !p.error).slice(0, 8);

  return (
    <aside className="glass flex w-[236px] shrink-0 flex-col overflow-hidden rounded-[24px]">
      <a href="#/" className="flex items-center gap-2.5 px-4 pt-5 pb-4">
        <BrandMark size={28} tile />
        <span className="truncate text-[15px] font-semibold tracking-tight">{PRODUCT_NAME}</span>
      </a>
      <nav className="space-y-0.5 px-2.5" aria-label="Navigation">
        {NAV.map((n) => (
          <NavItem key={n.href} href={n.href} icon={n.icon} label={n.label} on={n.match(parts)} count={n.href === "#/jobs" ? running : undefined} />
        ))}
      </nav>
      {recent.length > 0 && (
        <>
          <div className="px-4 pt-5 pb-1 text-[11px] font-medium text-ink-4">Récents</div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-auto px-2.5">
            {recent.map((p) => {
              const on = parts[0] === "p" && parts[1] === p.slug;
              return (
                <a key={p.slug} href={`#/p/${p.slug}`} className={cx("press flex h-[32px] items-center gap-2.5 rounded-[10px] px-3 text-[12.5px]", on ? "glass-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink")}>
                  <span className="h-[14px] w-[14px] shrink-0 rounded-[4px]" style={{ background: tintFor(p.slug).bg }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {busy.has(p.slug) && <span className="h-[7px] w-[7px] shrink-0 animate-pulse rounded-full bg-info" aria-label="Claude travaille" />}
                </a>
              );
            })}
          </div>
        </>
      )}
      <div className="mt-auto p-3">
        {upd?.newer && (
          <a href="#/settings" className="press mb-2 flex items-center gap-2 rounded-[12px] bg-accent-soft px-3 py-2 text-[12px] font-medium text-ink hover:bg-hover">
            <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-accent" aria-hidden="true" />
            Mise à jour {upd.latest} disponible
          </a>
        )}
        <a href="#/settings" className="press flex items-center gap-2.5 rounded-[16px] px-3 py-2.5 hover:bg-hover">
          <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-white/[0.1] text-[12px] font-semibold text-ink">A</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium text-ink">{info.device_name}</span>
            <Status tone="ok">Moteur actif · v{info.version}</Status>
          </span>
        </a>
      </div>
    </aside>
  );
}

function Shell({ info, children, jobs }: { info: AppInfo; children: ReactNode; jobs: Job[] }) {
  const parts = useHash().split("/").filter(Boolean);
  const [side, setSide] = useState(() => store.get("sidebar") !== "0");
  const toggleSide = useCallback(() => setSide((s) => (store.set("sidebar", s ? "0" : "1"), !s)), []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "9") {
        e.preventDefault();
        location.hash = "#/jobs";
      } else if (e.shiftKey && (e.key === "1" || e.code === "Digit1")) {
        e.preventDefault();
        toggleSide();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [toggleSide]);
  useEffect(() => {
    document.body.dataset.glow = parts.length === 0 ? "purple" : "warm";
  }, [parts.length]);

  return (
    <div className="flex h-full gap-[10px] p-[10px]">
      {side && <Sidebar parts={parts} jobs={jobs} info={info} />}
      <main className="min-w-0 flex-1 overflow-auto rounded-[24px]">{children}</main>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="grid min-h-full place-items-center p-6">{children}</div>;
}

export default function App() {
  const hash = useHash();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [setupDone, setSetupDone] = useState(() => sessionStorage.getItem("setupDone") === "1");
  const jobs = useJobs();
  const reloadApp = useCallback(() => {
    api.app().then(setInfo).catch((e) => setErr(errText(e)));
    api.environment().then(setEnv).catch(() => {});
  }, []);
  useEffect(() => {
    reloadApp();
  }, [reloadApp]);
  const openJob = useCallback((id: number) => {
    location.hash = `#/jobs/${id}`;
  }, []);

  if (err) {
    return (
      <Centered>
        <div className="max-w-[520px]">
          <ErrorNote>Le moteur ne répond pas : {err}</ErrorNote>
          <p className="mt-2 text-ink-2">Fermez puis relancez {PRODUCT_NAME}.</p>
          <Button className="mt-3" icon="refresh" onClick={() => (setErr(null), reloadApp())}>
            Réessayer
          </Button>
        </div>
      </Centered>
    );
  }
  if (!info || !env)
    return (
      <Centered>
        <div className="flex flex-col items-center gap-3">
          <BrandMark size={44} tile />
          <Loading>Démarrage…</Loading>
        </div>
      </Centered>
    );

  // the first screen of a session when something required is missing (no Claude key, no Node, ...)
  if ((!setupDone && !env.ok) || hash === "/setup") {
    return (
      <div className="h-full overflow-auto">
        <Setup
          onDone={() => {
            sessionStorage.setItem("setupDone", "1");
            setSetupDone(true);
            reloadApp();
            if (hash === "/setup") location.hash = "#/";
          }}
        />
      </div>
    );
  }

  const parts = hash.split("/").filter(Boolean);
  let page: ReactNode;
  if (parts[0] === "p" && parts[1]) page = <Project slug={parts[1]} jobs={jobs} openJob={openJob} />;
  else if (parts[0] === "machine") page = <Machine />;
  else if (parts[0] === "sketchup") page = <SketchUp />;
  else if (parts[0] === "calques") page = <Layers />;
  else if (parts[0] === "jobs") page = <JobsPage jobs={jobs} focus={parts[1] ? Number(parts[1]) : null} />;
  else if (parts[0] === "settings") page = <Settings info={info} reloadApp={reloadApp} />;
  else page = <Projects jobs={jobs} openJob={openJob} />;

  return (
    <Shell info={info} jobs={jobs}>
      {page}
    </Shell>
  );
}
