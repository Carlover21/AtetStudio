import { useEffect, useRef, useState } from "react";
import { api, errText, type Job, type KitchenPlan } from "./api";
import { isActive } from "./Jobs";
import { PlanView } from "./Kitchen";
import { Button, Card, cx, ErrorNote, field } from "./ui";

/** Relevé from pictures: photos of the room, videos (the app takes still frames from them) or a photo of the paper relevé.
 *  Claude reads them, rebuilds the walls with their dimensions, openings and technical points, and redraws the 2D plan. */

type Img = { type: string; data: string; name: string; url: string; from: string };
const MAX_IMAGES = 40;
const MAX_SIDE = 1600;

function canvasJpeg(src: CanvasImageSource, w: number, h: number) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  return { url, data: url.split(",")[1] };
}

async function photo(file: File, i: number): Promise<Img> {
  const bmp = await createImageBitmap(file);
  const { url, data } = canvasJpeg(bmp, bmp.width, bmp.height);
  bmp.close();
  return { type: "image/jpeg", data, url, name: `photo-${String(i).padStart(2, "0")}`, from: file.name };
}

/** Evenly spaced still frames of a video: one every ~3 s, between 4 and 12. */
async function frames(file: File, v: number, onProgress: (s: string) => void): Promise<Img[]> {
  const src = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = src;
  try {
    await new Promise<void>((ok, ko) => {
      video.onloadedmetadata = () => ok();
      video.onerror = () => ko(new Error(`${file.name} : vidéo illisible (essayez MP4).`));
    });
    const dur = video.duration;
    if (!isFinite(dur) || dur <= 0) throw new Error(`${file.name} : durée inconnue.`);
    const n = Math.max(4, Math.min(12, Math.round(dur / 3)));
    const out: Img[] = [];
    for (let k = 0; k < n; k++) {
      const t = (dur * (k + 0.5)) / n;
      await new Promise<void>((ok) => {
        video.onseeked = () => ok();
        video.currentTime = t;
      });
      const { url, data } = canvasJpeg(video, video.videoWidth, video.videoHeight);
      out.push({ type: "image/jpeg", data, url, name: `video-${String(v).padStart(2, "0")}-${String(k + 1).padStart(3, "0")}`, from: `${file.name} à ${t.toFixed(1)} s` });
      onProgress(`${file.name} : image ${k + 1}/${n}`);
    }
    return out;
  } finally {
    URL.revokeObjectURL(src);
  }
}

export function ReleveCard({ slug, jobs, onJobs }: { slug: string; jobs: Job[]; onJobs?: () => void }) {
  const [imgs, setImgs] = useState<Img[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState<KitchenPlan | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);

  // the current relevé, if the project has one (redrawn after each Claude job)
  const done = jobs.filter((j) => !isActive(j)).length;
  useEffect(() => {
    api.kitchen(slug).then((k) => (k.walls ? api.kitchenPlan(slug, []).then(setPlan) : setPlan(null))).catch(() => setPlan(null));
  }, [slug, done]);

  const add = async (files: FileList | File[]) => {
    setErr(null);
    setBusy("Préparation des images…");
    try {
      const list = [...files];
      let next = [...imgs];
      let v = new Set(imgs.filter((i) => i.name.startsWith("video-")).map((i) => i.name.slice(6, 8))).size;
      for (const f of list) {
        if (f.type.startsWith("video/")) next = [...next, ...(await frames(f, ++v, setBusy))];
        else if (f.type.startsWith("image/")) next = [...next, await photo(f, next.length + 1)];
        else throw new Error(`${f.name} : ni photo ni vidéo.`);
      }
      if (next.length > MAX_IMAGES) {
        setErr(`${next.length} images : seules les ${MAX_IMAGES} premières sont gardées.`);
        next = next.slice(0, MAX_IMAGES);
      }
      setImgs(next);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const send = () => {
    setBusy("Envoi…");
    setErr(null);
    api.releveMedia(slug, imgs.map(({ type, data, name }) => ({ type, data, name })), note)
      .then((r) => {
        setImgs([]);
        setMsg(r.jobs.length
          ? "Claude analyse les images : suivez-le dans Tâches. Le relevé et le plan 2D apparaissent ici à la fin."
          : `Images enregistrées dans ${r.folder}. Claude est réglé sur Claude Desktop : demandez-lui « refais le relevé à partir des photos de ce dossier ».`);
        onJobs?.();
      })
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(null));
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2">
        <div>
          <h2 className="text-[14px] font-semibold">Relevé depuis photos et vidéos</h2>
          <div className="text-[12px] text-ink-3">Photos de la pièce, vidéo du tour de la pièce ou photo du relevé papier : Claude refait les murs cotés, les ouvertures et les points techniques, puis redessine le plan 2D.</div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 px-5 pb-4 xl:grid-cols-[1fr_420px]">
        <div className="min-w-0 space-y-2">
          <div
            className={cx("flex cursor-pointer flex-col items-center justify-center rounded-[10px] border border-dashed px-4 py-5 text-center text-[12.5px]", drag ? "border-accent bg-accent-soft" : "border-line text-ink-3")}
            onClick={() => input.current?.click()}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), add(e.dataTransfer.files))}
          >
            <span className="font-medium text-ink">Déposez des photos ou des vidéos, ou cliquez pour choisir</span>
            <span>JPEG, PNG, HEIC exporté en JPEG, MP4, MOV, WebM · {MAX_IMAGES} images au plus (une vidéo donne 4 à 12 images)</span>
            <input ref={input} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => (e.target.files && add(e.target.files), (e.target.value = ""))} />
          </div>
          {imgs.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {imgs.map((im, i) => (
                <div key={i} className="relative shrink-0" title={im.from}>
                  <img src={im.url} className="h-[72px] w-[96px] rounded-[6px] object-cover" alt={im.from} />
                  <button type="button" className="absolute top-0.5 right-0.5 rounded bg-black/60 px-1 text-[11px] text-white" onClick={() => setImgs(imgs.filter((_, k) => k !== i))} title="Retirer">✕</button>
                  {im.name.startsWith("video-") && <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 text-[10px] text-white">vidéo</span>}
                </div>
              ))}
            </div>
          )}
          <textarea className={cx(field, "min-h-[64px] w-full px-2 py-1.5 text-[12.5px]")} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Cotes prises sur place, si vous en avez (ex. : mur de la fenêtre 3,20 m ; hauteur 2,50 m ; gaz à 1,10 m du coin gauche). Elles passent avant les estimations." />
          <div className="flex flex-wrap items-center gap-2">
            <Button small variant="primary" disabled={!imgs.length || !!busy} onClick={send}>
              Analyser et refaire le relevé ({imgs.length} image{imgs.length > 1 ? "s" : ""})
            </Button>
            {imgs.length > 0 && !busy && <Button small variant="ghost" onClick={() => setImgs([])}>Tout retirer</Button>}
            {busy && <span className="text-[12px] text-ink-3">{busy}</span>}
          </div>
          {msg && <div className="text-[12px] text-ink-2">{msg}</div>}
          {err && <ErrorNote>{err}</ErrorNote>}
        </div>
        <div>
          {plan ? (
            <>
              <PlanView plan={plan} used={new Set()} />
              <div className="mt-1 text-[11px] text-ink-4">Relevé actuel du projet · bleu = fenêtres, orange = gaz, bleu foncé = eau · <span style={{ color: "#e0632b" }}>pointillés orange et « ? » = à vérifier sur place</span>. Le plan DXF de l'existant est dans le dossier « Plans ».</div>
            </>
          ) : (
            <div className="flex h-full min-h-[120px] items-center justify-center rounded-[8px] border border-line text-[12px] text-ink-4">Pas encore de relevé pour ce projet.</div>
          )}
        </div>
      </div>
    </Card>
  );
}
