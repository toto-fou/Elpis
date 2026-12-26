// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/recording.mjs — recording of the help clips in one language: throwaway instance of the real core, browser, frames of the page, WebM VP9 encoding within a budget */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import i18next from "i18next";
import {
  DEPOT,
  Client,
  attendreMontage,
  contexteConnecte,
  demarrerCoreReel,
  lancerNavigateur,
} from "../../lib/core-reel.mjs";

/** Window filmed: a 16:10 desktop, brought down to the size of the clip. */
export const VIEW = { width: 1280, height: 800 };
export const CLIP = { width: 960, height: 600, fps: 12 };
/** Limits: one gesture fits in 5 s, a sequence in 12 s; weight of a clip, and of all the clips of a language. */
export const BUDGET = { gesture: 5, sequence: 12, bytesPerClip: 120_000, bytesPerLanguage: 3_000_000 };

const LOCALES = path.join(DEPOT, "packages/i18n/locales");
const REGISTRY = JSON.parse(fs.readFileSync(path.join(DEPOT, "packages/i18n/languages.json"), "utf8"));
const FFMPEG = process.env.ELPIS_FFMPEG || "ffmpeg";
/** VP9 quality (higher = lighter); ELPIS_CLIP_CRF is for compression trials. */
const CRF = process.env.ELPIS_CLIP_CRF || "44";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const quoted = (text) => JSON.stringify(text);

/** Languages with a written guide: the ones whose clips are recorded. */
export const GUIDE_LANGUAGES = REGISTRY.filter(
  (l) =>
    l.status !== "pseudo" &&
    fs.existsSync(path.join(DEPOT, "docs", l.code === "en" ? "" : l.code, "user-guide.md")),
).map((l) => l.code);

/** Folder of a language's clips, the one the guide of that language links to. */
export const clipsFolder = (lang) => path.join(DEPOT, "docs/media/help", lang);

function catalogues(code) {
  return Object.fromEntries(
    fs
      .readdirSync(path.join(LOCALES, code))
      .map((n) => [
        n.replace(/\.json$/, ""),
        JSON.parse(fs.readFileSync(path.join(LOCALES, code, n), "utf8")),
      ]),
  );
}

/** What a scene works with in the language recorded: `t` reads the interface's catalogues (an unknown key throws), `l` picks a demonstration text (English when the language has none), `openStage` starts the instance. */
export function inLanguage(lang) {
  const language = REGISTRY.find((l) => l.code === lang);
  if (!language) throw new Error(`language not in languages.json: ${lang}`);
  const bundles = catalogues(lang);
  const i18n = i18next.createInstance();
  void i18n.init({
    lng: lang,
    fallbackLng: false,
    ns: Object.keys(bundles),
    defaultNS: false,
    resources: { [lang]: bundles },
    interpolation: { escapeValue: false },
    initAsync: false,
    parseMissingKeyHandler: (key) => {
      throw new Error(`${lang}: no text for ${key}`);
    },
  });
  const l = (texts) => texts[lang] ?? texts.en;
  const tools = { lang, t: i18n.t.bind(i18n), l, model: l({ fr: "assistant-local", en: "local-assistant" }) };
  return { ...tools, openStage: (options) => openStage(tools, language, options) };
}

// The three fixture chats of the account, created again in the language recorded.
const FIXTURE_CHATS = [
  {
    fr: [
      "Recettes de cuisine",
      "Une idée de plat pour ce soir ?",
      "Un risotto aux champignons : trente minutes et une seule casserole.",
    ],
    en: [
      "Cooking recipes",
      "A dish idea for tonight?",
      "A mushroom risotto: thirty minutes and a single pan.",
    ],
  },
  {
    fr: [
      "Voyage en Italie",
      "Combien de jours faut-il pour visiter Rome ?",
      "Trois jours suffisent pour les grands sites, quatre avec les musées.",
    ],
    en: [
      "Trip to Italy",
      "How many days does it take to visit Rome?",
      "Three days are enough for the main sights, four with the museums.",
    ],
  },
  {
    fr: [
      "Notes de lecture",
      "Résume le premier chapitre.",
      "Le narrateur rentre au village et retrouve la maison fermée.",
    ],
    en: [
      "Reading notes",
      "Summarize the first chapter.",
      "The narrator returns to the village and finds the house shut.",
    ],
  },
];
async function translateFixtures(api, chats, l) {
  for (const [i, chat] of chats.entries()) {
    const [title, question, answer] = l(FIXTURE_CHATS[i]);
    await api.req("DELETE", `/api/saved/chats/${chat.id}`);
    ({ id: chat.id } = await api.req("POST", "/api/saved/chats/new", {}));
    await api.req("PUT", `/api/saved/chats/${chat.id}/save-messages`, {
      title,
      messages: [
        { role: "user", content: question },
        { role: "assistant", content: answer },
      ],
    });
  }
}

// Instance in the language recorded, browser and page signed in with the demonstration account, full animations.
async function openStage(
  { lang, l, model },
  language,
  {
    account = "user",
    path: start = "/",
    context = {},
    llm = {},
    envSup = {},
    configSup = {},
    ...coreOptions
  } = {},
) {
  const core = await demarrerCoreReel({
    tokParS: 60,
    ...coreOptions,
    llm: { modele: model, ...llm },
    envSup: { LLAMA_MODEL: model, ...envSup },
    configSup: { i18n: { default_language: lang }, ...configSup, llama: { model, ...configSup.llama } },
  });
  core.llm.etat.titreParDefaut = l({ fr: "Nouvelle conversation", en: "New chat" });
  const region = new Intl.Locale(language.intl).maximize();
  // Native fields of the browser (dates, lists) follow the language too.
  const before = process.env.LANGUAGE;
  process.env.LANGUAGE = `${region.language}_${region.region}`;
  const browser = await lancerNavigateur().finally(() => {
    if (before === undefined) delete process.env.LANGUAGE;
    else process.env.LANGUAGE = before;
  });
  const locale = `${region.language}-${region.region}`;
  const signedIn = (url, who, options = {}) =>
    contexteConnecte(browser, url, core.comptes[who], {
      viewport: VIEW,
      reducedMotion: "no-preference",
      locale,
      ...options,
    });
  const ctx = await signedIn(core.urlMain, account, context);
  const page = await ctx.newPage();
  // No sandbox in the throwaway instance: its tree is answered empty, a failure message never enters the picture.
  await page.route("**/api/sandbox/tree", (route) =>
    route.fulfill({
      json: {
        root: "work",
        items: [],
        truncated: false,
        max_entries: 20000,
        folders: [{ path: "", mtime_ns: "1", truncated: false, items: [] }],
        gone: [],
      },
    }),
  );
  const api = new Client(core.urlMain);
  await api.req("POST", "/api/login-lite", core.comptes[account]);
  if (account === "user") await translateFixtures(api, core.chats, l);
  await page.goto(core.urlMain + start);
  await attendreMontage(page);
  const close = async () => {
    await browser.close().catch(() => {});
    await core.arreter();
  };
  return { core, browser, ctx, page, api, path: start, signedIn, close };
}

/** Puts the page back on its starting screen, mounted and at rest, before a clip is prepared. */
export async function backToStart(stage) {
  await stage.page.goto(stage.core.urlMain + stage.path);
  await attendreMontage(stage.page);
  await parkPointer(stage.page);
  await wait(300);
}

/** Moves the real pointer out of the picture: no hover is left when the clip starts. */
export async function parkPointer(page) {
  await page.mouse.move(VIEW.width - 4, VIEW.height - 4);
}

/** Waits for the finished transitions and animations of the page (a window opening, a theme fading in). */
export async function atRest(page) {
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
    null,
    { polling: 50 },
  );
}

// Time-stamped JPEG frames → WebM VP9: each frame holds until the next one, the last for `hold` seconds.
function encode(frames, output, { frame, hold }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "elpis-clip-"));
  try {
    const lines = [];
    frames.forEach((im, i) => {
      const f = path.join(tmp, `i${String(i).padStart(5, "0")}.jpg`);
      fs.writeFileSync(f, im.data);
      const next = frames[i + 1];
      if (next) lines.push(`file '${f}'`, `duration ${Math.max(0.001, next.t - im.t).toFixed(3)}`);
      // The concat demuxer ignores the duration of the last entry and repeats the one before: the last frame is written twice, half of its hold each.
      else
        lines.push(
          `file '${f}'`,
          `duration ${(hold / 2).toFixed(3)}`,
          `file '${f}'`,
          `duration ${(hold / 2).toFixed(3)}`,
        );
    });
    const list = path.join(tmp, "list.txt");
    fs.writeFileSync(list, lines.join("\n") + "\n");
    const [x, y, w, h] = frame;
    const filter = `crop=${w}:${h}:${x}:${y},scale=${CLIP.width}:${CLIP.height}:flags=lanczos,fps=${CLIP.fps}`;
    const r = spawnSync(
      FFMPEG,
      [
        "-v",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list,
        "-vf",
        filter,
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-crf",
        CRF,
        "-b:v",
        "0",
        "-g",
        "240",
        "-row-mt",
        "1",
        "-deadline",
        "good",
        "-cpu-used",
        "1",
        "-pix_fmt",
        "yuv420p",
        output,
      ],
      { encoding: "utf8" },
    );
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr || r.error}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Duration of the encoded file, read by ffprobe: the one the budget limits.
function realDuration(file) {
  const r = spawnSync(
    process.env.ELPIS_FFPROBE || "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  );
  const d = Number(String(r.stdout).trim());
  if (r.status !== 0 || !Number.isFinite(d))
    throw new Error(`ffprobe: ${r.stderr || r.error || "unreadable duration"}`);
  return d;
}

/** Films `play` on `page` and writes `<folder>/<name>.webm`; `frame` [x, y, width, height] in 16:10, `max` in seconds. */
export async function record(
  page,
  name,
  folder,
  { frame = [0, 0, VIEW.width, VIEW.height], max = BUDGET.gesture, hold = 0.9 },
  play,
) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`invalid clip name: ${name}`);
  if (Math.abs(frame[2] / frame[3] - 1.6) > 0.01) throw new Error(`${name}: frame is not 16:10`);
  const frames = [];
  let start = null;
  const actions = await page.screencast.showActions({
    cursor: "pointer",
    duration: 350,
    style: { title: "display: none" },
  });
  let playedAt = 0;
  await page.screencast.start({
    size: VIEW,
    quality: 92,
    onFrame: ({ data, timestamp }) => {
      frames.push({ data, t: timestamp / 1000, received: Date.now() });
    },
  });
  try {
    await wait(150);
    start = frames.length ? frames[frames.length - 1].t : null;
    await play({ pause: wait });
    playedAt = Date.now();
    // The last state must be painted then received before the stop: two frames of the page, then a short delay.
    await page
      .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      .catch(() => {});
    await wait(300);
  } finally {
    await page.screencast.stop();
    await actions.dispose?.();
  }
  if (!frames.length) throw new Error(`${name}: no frame received`);
  // The last frame before the start opens the clip: the still opening does not depend on a repaint.
  const first =
    start === null
      ? 0
      : Math.max(
          0,
          frames.findLastIndex((im) => im.t <= start),
        );
  const shot = frames.slice(first);
  fs.mkdirSync(folder, { recursive: true });
  const output = path.join(folder, `${name}.webm`);
  // A still screen sends no more frames: the time spent without a repaint at the end adds to the hold of the last one.
  const still = Math.max(0, playedAt - shot[shot.length - 1].received) / 1000;
  encode(shot, output, { frame, hold: hold + still });
  const duration = realDuration(output);
  const bytes = fs.statSync(output).size;
  const alerts = [];
  if (duration > max + 0.05) alerts.push(`duration ${duration.toFixed(1)} s > ${max} s`);
  if (bytes > BUDGET.bytesPerClip) alerts.push(`weight ${bytes} B > ${BUDGET.bytesPerClip} B`);
  console.log(
    `  ${alerts.length ? "✗" : "✓"} ${name}.webm  ${duration.toFixed(1)} s  ${(bytes / 1024).toFixed(0)} KB  ${shot.length} frames${alerts.length ? "  — " + alerts.join(", ") : ""}`,
  );
  return { name, ok: alerts.length === 0 };
}

/** Weight of a folder of clips. */
export function folderWeight(folder) {
  if (!fs.existsSync(folder)) return 0;
  return fs
    .readdirSync(folder)
    .filter((n) => n.endsWith(".webm"))
    .reduce((s, n) => s + fs.statSync(path.join(folder, n)).size, 0);
}
