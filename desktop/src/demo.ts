// « Démo guidée »: open the app with ?demo=1 (optionally &wait=<seconds>) and it plays a real scenario by itself,
// for presentations and screen recordings: a visible cursor moves to each control, text is typed letter by letter,
// buttons are really clicked (the project, the cabinets, the SketchUp drawing and the DXF files are real), and a
// caption names each step. Nothing runs without ?demo=1.

type Cab = { name: string; type: "Bas" | "Haut" | "Colonne"; fronts: "Portes" | "Tiroirs"; width: string; count: string; height?: string };

const PROJECT = { name: "Cuisine Mansouri", client: "Mme Mansouri, Oran", notes: "Mur de 3,00 m, plafond 2,60 m. Évier sous la fenêtre." };
const CABINETS: Cab[] = [
  { name: "Bas 600", type: "Bas", fronts: "Portes", width: "600", count: "1" },
  { name: "Évier 800", type: "Bas", fronts: "Portes", width: "800", count: "2" },
  { name: "Tiroirs 600", type: "Bas", fronts: "Tiroirs", width: "600", count: "3" },
  { name: "Colonne four 600", type: "Colonne", fronts: "Portes", width: "600", count: "1" },
  { name: "Haut 600", type: "Haut", fronts: "Portes", width: "600", count: "1" },
  { name: "Haut 800", type: "Haut", fronts: "Portes", width: "800", count: "2" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cursor: HTMLDivElement;
let caption: HTMLDivElement;
let pos = { x: 40, y: 40 };

function setupOverlay() {
  const css = document.createElement("style");
  css.textContent = `
    #demo-cursor { position: fixed; z-index: 99999; left: 0; top: 0; width: 26px; height: 26px; pointer-events: none;
      transition: transform .75s cubic-bezier(.45,.05,.25,1); filter: drop-shadow(0 2px 4px rgba(0,0,0,.5)); }
    #demo-cursor.press svg { transform: scale(.85); }
    #demo-cursor svg { transition: transform .12s; transform-origin: 3px 3px; }
    .demo-ripple { position: fixed; z-index: 99998; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
      border: 3px solid #e08a2e; pointer-events: none; animation: demo-rip .6s ease-out forwards; }
    @keyframes demo-rip { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.4); opacity: 0 } }
    #demo-caption { position: fixed; z-index: 99997; left: 50%; top: 14px; transform: translateX(-50%); max-width: 90%;
      padding: 12px 20px; border-radius: 14px; background: rgba(20,22,26,.92); color: #fff; font: 600 16px/1.35 system-ui, sans-serif;
      box-shadow: 0 10px 30px rgba(0,0,0,.4); border: 1px solid rgba(255,255,255,.12); transition: opacity .3s; text-align: center; }
    #demo-caption small { display: block; font-weight: 400; font-size: 13px; opacity: .75; margin-top: 2px; }
    .demo-focus { outline: 3px solid #e08a2e !important; outline-offset: 2px; transition: outline .2s; }`;
  document.head.appendChild(css);
  cursor = document.createElement("div");
  cursor.id = "demo-cursor";
  cursor.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  document.body.appendChild(cursor);
  caption = document.createElement("div");
  caption.id = "demo-caption";
  caption.style.opacity = "0";
  document.body.appendChild(caption);
  place(pos.x, pos.y, false);
}

function place(x: number, y: number, animate = true) {
  cursor.style.transition = animate ? "" : "none";
  cursor.style.transform = `translate(${x}px, ${y}px)`;
  pos = { x, y };
}

async function say(title: string, sub = "") {
  caption.style.opacity = "0";
  await sleep(250);
  caption.innerHTML = `${title}${sub ? `<small>${sub}</small>` : ""}`;
  caption.style.opacity = "1";
  await sleep(900);
}

async function find(test: () => HTMLElement | null | undefined, timeout = 20000): Promise<HTMLElement> {
  const t0 = Date.now();
  for (;;) {
    const el = test();
    if (el) return el;
    if (Date.now() - t0 > timeout) throw new Error("démo : élément introuvable");
    await sleep(150);
  }
}

const byText = (sel: string, text: string) => () =>
  [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled && e.textContent?.trim() === text);

/** The input or select inside the <label> whose own text starts with `label`. */
const field = (label: string) => () => {
  for (const l of document.querySelectorAll<HTMLLabelElement>("label")) {
    const own = [...l.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (own.startsWith(label) && l.offsetParent !== null) return l.querySelector<HTMLElement>("input, select, textarea");
  }
  return null;
};

async function moveTo(el: HTMLElement) {
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  await sleep(450);
  const r = el.getBoundingClientRect();
  place(r.left + Math.min(r.width / 2, 60), r.top + r.height / 2);
  await sleep(800);
}

async function click(el: HTMLElement) {
  await moveTo(el);
  cursor.classList.add("press");
  const rip = document.createElement("div");
  rip.className = "demo-ripple";
  rip.style.left = `${pos.x}px`;
  rip.style.top = `${pos.y}px`;
  document.body.appendChild(rip);
  setTimeout(() => rip.remove(), 700);
  await sleep(140);
  cursor.classList.remove("press");
  el.click();
  await sleep(500);
}

function setNative(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

async function type(el: HTMLElement, text: string, perChar = 75) {
  await click(el);
  const input = el as HTMLInputElement;
  input.classList.add("demo-focus");
  input.focus();
  setNative(input, "");
  await sleep(200);
  for (let i = 1; i <= text.length; i++) {
    setNative(input, text.slice(0, i));
    await sleep(perChar + Math.random() * 40);
  }
  await sleep(250);
  input.classList.remove("demo-focus");
}

async function choose(el: HTMLElement, optionText: string) {
  await click(el);
  const s = el as HTMLSelectElement;
  s.classList.add("demo-focus");
  const o = [...s.options].find((x) => x.text === optionText);
  if (o) setNative(s, o.value);
  await sleep(600);
  s.classList.remove("demo-focus");
}

async function untilText(test: () => boolean, timeout = 120000) {
  const t0 = Date.now();
  while (!test() && Date.now() - t0 < timeout) await sleep(300);
}

async function run() {
  // 1. the project
  location.hash = "#/";
  await sleep(1200);
  await say("Atet Studio", "Du dessin à la machine, pour l'atelier Atet Design");
  await sleep(1200);
  await say("1. Créer le projet", "Une cuisine = un projet");
  await click(await find(byText("button", "Nouveau projet")));
  await type(await find(field("Nom du projet")), PROJECT.name);
  await type(await find(field("Client")), PROJECT.client, 55);
  await type(await find(field("Notes")), PROJECT.notes, 35);
  await click(await find(byText("button", "Créer")));
  await find(byText("button", "Ajouter un meuble"));
  await sleep(900);

  // 2. the cabinets
  await say("2. Ajouter les meubles", "Type, largeur, façades : la position se calcule toute seule");
  for (let i = 0; i < CABINETS.length; i++) {
    const c = CABINETS[i];
    await click(await find(byText("button", "Ajouter un meuble")));
    await choose(await find(field("Type")), c.type);
    await type(await find(field("Nom")), c.name, 60);
    if (c.fronts !== "Portes") await choose(await find(field("Façades")), c.fronts);
    await type(await find(field("Largeur")), c.width, 110);
    await type(await find(field(c.fronts === "Tiroirs" ? "Nombre de tiroirs" : "Nombre de portes")), c.count, 110);
    if (i === 0) {
      await say("Aperçu et liste de débit", "Chaque panneau, à ses cotes, avant de dessiner");
      await click(await find(byText("button", "Aperçu et liste de débit")));
      await sleep(2600);
      await say("2. Ajouter les meubles", "Type, largeur, façades : la position se calcule toute seule");
    }
    await click(await find(byText("button", "Enregistrer")));
    await sleep(700);
  }

  // 3. SketchUp
  await say("3. Dessiner dans SketchUp", "Un clic : toute la cuisine, panneau par panneau");
  await click(await find(byText("button", "Tout dessiner")));
  await untilText(() => document.body.innerText.includes(`${CABINETS.length}/${CABINETS.length} dessinés`));
  await sleep(1500);

  // 4. DXF
  await say("4. Les fichiers DXF pour 2020", "Contours et perçages sur les calques de l'atelier");
  await click(await find(byText("button", "Créer tous les DXF")));
  await untilText(() => document.body.innerText.includes(`${CABINETS.length}/${CABINETS.length} fichiers`));
  await sleep(1200);
  await click(await find(byText("button", "Vérifier les calques")));
  await sleep(2200);

  // 5. the 2020 CAD view
  await say("5. Contrôle avant 2020 CAM", "Chaque panneau et chaque perçage, à l'échelle");
  await click(await find(() => [...document.querySelectorAll<HTMLAnchorElement>("nav a")].find((a) => a.textContent?.includes("2020 CAD"))));
  const proj = (await find(() => document.querySelectorAll("select")[0] as HTMLElement)) as HTMLSelectElement;
  await click(proj);
  const opt = [...proj.options].find((o) => o.text === PROJECT.name);
  if (opt) setNative(proj, opt.value);
  await sleep(900);
  const file = (await find(() => document.querySelectorAll("select")[1] as HTMLElement)) as HTMLSelectElement;
  await click(file);
  const f = [...file.options].find((o) => o.text.startsWith("Bas_600"));
  if (f) setNative(file, f.value);
  await sleep(2500);
  await moveTo(await find(() => document.querySelector("svg[role=img]") as HTMLElement));
  await sleep(2500);

  await say("Prêt pour 2020 CAM et la machine CNC", "Atet Studio · Rayan AI Solutions");
  await sleep(4000);
  caption.style.opacity = "0";
}

export function startDemoIfAsked() {
  const q = new URLSearchParams(location.search);
  if (q.get("demo") !== "1") return;
  const wait = Number(q.get("wait") || "0");
  try {
    sessionStorage.setItem("setupDone", "1");
  } catch {
    /* private mode */
  }
  setTimeout(() => {
    setupOverlay();
    run().catch((e) => say("Démo interrompue", String(e?.message || e)));
  }, Math.max(1500, wait * 1000));
}
