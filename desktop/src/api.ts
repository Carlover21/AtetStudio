// The engine's JSON, typed. Shapes follow engine/atet_engine/app.py and projects.py.
// Every URL is relative: the engine serves this UI, so the boot cookie goes with each request (fetch, SSE).

export type CabinetType = "base" | "wall" | "tall";
export type Fronts = "doors" | "drawers" | "none";
export type CabinetSpec = {
  name: string;
  type: CabinetType;
  width?: number;
  height?: number;
  depth?: number;
  thickness?: number;
  back_thickness?: number;
  plinth?: number;
  shelves?: number;
  fronts?: Fronts;
  front_count?: number;
  gap?: number;
};
export type Position = { x: number; y: number; z: number };
export type Cabinet = { spec: CabinetSpec; position: Position; drawn: boolean };

export type Project = {
  name: string;
  client: string;
  notes: string;
  created: number;
  updated: number;
  session_id: string | null;
  cabinets: Cabinet[];
};
export type ProjectCard = { slug: string; name: string; client: string; cabinets: number; drawn: number; updated: number; error?: string };
export type ProjectFile = { name: string; path: string; size: number; modified: number };
export type ProjectDetail = {
  slug: string;
  dir: string;
  project: Project;
  files: ProjectFile[];
  usage: { runs: number; cost_usd: number; last: { prompt?: string; at: number; cost_usd?: number } | null };
};

export type Job = {
  id: number;
  slug: string;
  queue: "claude" | "light";
  kind: string;
  title: string;
  status: "queued" | "running" | "cancelling" | "done" | "failed" | "cancelled" | "interrupted" | "skipped";
  depends_on: number | null;
  grp: string | null;
  created: number;
  started: number | null;
  finished: number | null;
  progress: number | null;
  eta_s: number | null;
  error: string | null;
  result: any;
};
export type LogLine = { seq: number; ts: number; kind: string; text: string };

export type AppInfo = {
  app: string;
  version: string;
  mode: "dev" | "installed";
  workspace: string;
  data: string;
  runner: "cli" | "sdk" | "desktop";
  device_name: string;
  tools: { claude: string | null; node: string | null; connector: string };
};
export type EnvItem = { id: string; label: string; ok: boolean; detail: string; required: boolean; fix: string | null };
export type Found = { name: string; version: number; exe: string };
export type Detected = {
  scanned: string;
  sketchup: Found[];
  autocad: Found[];
  cam2020: { folder: string; exe: string; version: number }[];
  basecad: { folder: string; exports: string; version: number }[];
  programs: { folder: string; count: number; modified: string } | null;
};
export type EnvCheck = { ok: boolean; items: EnvItem[]; mode: string; workspace: string; runner: string; resources: string };
export type Settings = {
  runner: "cli" | "sdk" | "desktop";
  model: string | null;
  effort: string | null;
  max_budget_usd: number;
  max_turns: number;
  limits: { claude: number; light: number };
  sketchup_port: number;
  machine_folder: string;
  cam_folder: string;
  cad_export_folder: string;
  cam2020_folder: string;
  basecad_folder: string;
  detected: Detected | null;
  update_repo: string;
  has_api_key: boolean;
  api_key_source: "settings" | "env" | null;
};
export type UpdateInfo = {
  current: string; latest: string | null; newer: boolean; can_install: boolean; repo: string;
  notes: string; published: string | null; page: string | null; message: string | null;
  asset: { name: string; size: number } | null;
};
export type UpdateStatus = { state: "idle" | "downloading" | "ready" | "error"; done: number; total: number; version: string | null; error: string | null };
export type Atelier = {
  cadLayers: { contour: string; label: string; drill_v: string; drill_v_through: string; drill_h: string };
  allowedCadLayers: string[];
  sketchupTags: Record<string, string>;
};
export type LayerCheck = {
  file: string;
  verdict: string;
  ok: boolean;
  allowed_layers: string[];
  entities_per_layer: Record<string, number>;
  unknown_layers: string[];
  probable_typos: { found: string; expected: string }[];
  declared_but_empty: string[];
  empty_drawing: boolean;
};
export type DxfShape =
  | { k: "line" | "poly"; l: string; pts: number[][]; closed?: boolean }
  | { k: "circle"; l: string; c: number[]; r: number }
  | { k: "text"; l: string; at: number[]; h: number; t: string };
export type DxfView = { path: string; name: string; box: number[]; layers: Record<string, number>; shapes: DxfShape[]; other: number };
export type Program ={ name: string; size: number; modified: string };
export type LibraryStatus = { imported: string | null; stale: boolean; changed: string[]; missing: boolean };
export type SketchupCabinet = { name: string; spec: CabinetSpec; origin_mm?: number[] };

export type RunItemType = "base" | "tall" | "wall" | "appliance" | "gap";
export type RunItem = { type: RunItemType; width: number; name?: string; label?: string; fronts?: Fronts; front_count?: number; height?: number; depth?: number; z?: number };
export type Run = { wall: string; base: RunItem[]; wall_units: RunItem[]; align?: "start" | "end"; start?: number | null };
export type RoomShape = { shape: "I" | "L" | "U"; a: number; b: number; height?: number };
export type KitchenState = { walls: { name: string; length: number }[] | null; runs: Run[] | null; room: RoomShape | null; legacy: boolean };
export type PlanWall = {
  name: string; length: number; o: number[]; d: number[]; n: number[]; uncertain?: boolean;
  openings: { kind: string; from: number; width: number; uncertain?: boolean }[]; points: { kind: string; from: number; uncertain?: boolean }[];
};
export type PlanItem = { wall: number; from: number; width: number; depth: number; kind: string; name: string; z: number };
export type KitchenPlan = {
  walls: PlanWall[]; items: PlanItem[]; error: string | null; warnings: string[];
  report: { wall: number; name: string; line: "base" | "wall"; start: number; end: number; used: number; free: number }[];
};

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = await r.json();
      if (j?.detail) msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return r.json();
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const q = (s: string) => encodeURIComponent(s);

export const api = {
  app: () => req<AppInfo>("/api/app"),
  updateCheck: (force = false) => req<UpdateInfo>(`/api/update${force ? "?force=true" : ""}`),
  updateStart: () => req<UpdateStatus>("/api/update", { method: "POST" }),
  updateStatus: () => req<UpdateStatus>("/api/update/status"),
  settings: () => req<Settings>("/api/settings"),
  saveSettings: (patch: Partial<Omit<Settings, "has_api_key" | "api_key_source" | "detected">>) => req<Settings>("/api/settings", json("PUT", patch)),
  setApiKey: (key: string) => req<Settings>("/api/settings/apikey", json("POST", { key })),
  atelier: () => req<Atelier>("/api/atelier"),
  saveAtelier: (patch: Partial<Atelier>) => req<Atelier>("/api/atelier", json("PUT", patch)),
  environment: () => req<EnvCheck>("/api/environment"),
  detect: () => req<Detected & { text: string; applied: Record<string, string> }>("/api/environment/detect", { method: "POST" }),
  setup: () => req<{ jobs: Job[] }>("/api/environment/setup", { method: "POST" }),
  pick: (kind: "folder" | "dxf" | "pgm", start = "") => req<{ path: string | null }>("/api/pick", json("POST", { kind, start })).then((r) => r.path),
  reveal: (path: string) => req<{ ok: boolean }>("/api/reveal", json("POST", { path })),

  projects: () => req<ProjectCard[]>("/api/projects"),
  createProject: (p: { name: string; client: string; notes: string }) => req<ProjectDetail>("/api/projects", json("POST", p)),
  project: (slug: string) => req<ProjectDetail>(`/api/projects/${slug}`),
  patchProject: (slug: string, patch: Partial<Pick<Project, "name" | "client" | "notes" | "cabinets">>) => req<ProjectDetail>(`/api/projects/${slug}`, json("PATCH", patch)),
  preview: (slug: string, cabinet: CabinetSpec) => req<{ text: string }>(`/api/projects/${slug}/preview`, json("POST", { cabinet })),
  draw: (slug: string, i: number) => req<{ text: string; project: ProjectDetail }>(`/api/projects/${slug}/cabinets/${i}/draw`, { method: "POST" }),
  dxf: (slug: string, i: number, split = false) => req<{ text: string; project: ProjectDetail }>(`/api/projects/${slug}/cabinets/${i}/dxf`, json("POST", { split })),
  newKitchen: (b: { name: string; client: string; prompt: string; photos: { type: string; data: string }[] }) => req<{ slug: string; jobs: Job[] }>("/api/kitchen", json("POST", b)),
  ask: (slug: string, prompt: string) => req<{ jobs: Job[] }>(`/api/projects/${slug}/ask`, json("POST", { prompt })),
  releveMedia: (slug: string, images: { type: string; data: string; name: string }[], note: string) =>
    req<{ jobs: Job[]; folder: string; photos: string[] }>(`/api/projects/${slug}/releve-media`, json("POST", { images, note })),
  kitchen: (slug: string) => req<KitchenState>(`/api/projects/${slug}/kitchen`),
  kitchenPlan: (slug: string, runs: Run[], room?: RoomShape | null) => req<KitchenPlan>(`/api/projects/${slug}/kitchen`, json("POST", { runs, room, dry_run: true })),
  kitchenSave: (slug: string, runs: Run[], room: RoomShape | null, draw: boolean) =>
    req<{ text: string; project: ProjectDetail }>(`/api/projects/${slug}/kitchen`, json("POST", { runs, room, draw })),
  sketchupCabinets: () => req<SketchupCabinet[] | string>("/api/sketchup/cabinets"),

  viewDxf: (path: string) => req<DxfView>(`/api/dxf?path=${q(path)}`),
  renameLayer: (path: string, from: string, to: string) => req<{ renamed: number; view: DxfView }>("/api/dxf/rename-layer", json("POST", { path, from, to })),
  open: (path: string) => req<{ ok: boolean }>("/api/open", json("POST", { path })),
  checkLayers: (path: string) => req<LayerCheck>("/api/layers/check", json("POST", { path })),
  programs: (folder = "") => req<Program[]>(`/api/machine/programs${folder ? `?folder=${q(folder)}` : ""}`),
  send: (path: string, overwrite = false) => req<{ text: string }>("/api/machine/send", json("POST", { path, overwrite })),
  camSend: (slug: string, overwrite = false) => req<{ text: string }>(`/api/projects/${slug}/cam-send`, json("POST", { overwrite })),
  validation: (slug: string) => req<{ text: string; pdf: string | null }>(`/api/projects/${slug}/validation`, { method: "POST" }),
  goProd: (slug: string) => req<{ text: string; pdf: string | null }>(`/api/projects/${slug}/go-prod`, { method: "POST" }),
  libraryStatus: () => req<LibraryStatus>("/api/library/status"),
  libraryRefresh: () => req<{ text: string }>("/api/library/refresh", { method: "POST" }),
  checkJobs: (limit?: number) => req<{ text: string }>("/api/library/check-jobs", json("POST", limit ? { limit } : {})),

  jobs: (slug?: string) => req<Job[]>(`/api/jobs${slug ? `?slug=${q(slug)}` : ""}`),
  cancel: (id: number) => req<Job>(`/api/jobs/${id}/cancel`, { method: "POST" }),
};

export function clock(s: number) {
  s = Math.max(0, Math.round(s));
  const m = Math.floor(s / 60);
  return m ? `${m} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`;
}
export const basename = (p: string | null | undefined) => (p ?? "").split(/[\\/]/).pop() ?? "";
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const when = (t: number) => new Date(t * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

export const TYPE_LABEL: Record<CabinetType, string> = { base: "Bas", wall: "Haut", tall: "Colonne" };
export const TYPE_DEFAULTS: Record<CabinetType, { height: number; depth: number; plinth: number; shelves: number; z: number }> = {
  base: { height: 760, depth: 530, plinth: 100, shelves: 1, z: 0 },
  wall: { height: 720, depth: 330, plinth: 0, shelves: 2, z: 1400 },
  tall: { height: 2000, depth: 530, plinth: 100, shelves: 4, z: 0 },
};
