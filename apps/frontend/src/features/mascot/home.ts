// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/mascot/home.ts — home screen scene: the word ELPIS (or KIKI) in pixel art and the mascot playing around it, drawn on a canvas at integer scale. */
import { TYPEFACES, DEFAULT_WORD as ELPIS_WORD, WORDS, LETTER_HEIGHT, DEFAULT_TYPEFACE } from "./typefaces";
import type { Glyph, Typeface } from "./typefaces";
import { SCENARIOS, RANDOM_SCENARIOS } from "./scenes";
import type { Act, Scenario } from "./scenes";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";

interface SpriteData {
  format?: "sprite";
  palette?: Record<string, readonly number[]>;
  anims: Record<string, string[][]>;
  cadre?: string;
  cadence?: Record<string, number>;
}

interface AtlasData {
  format: "atlas";
  image: string;
  case: readonly [number, number];
  colonnes: number;
  perso: readonly [number, number];
  anims: Record<string, number[]>;
  grandir?: number;
  points?: Record<string, unknown>;
  points_images?: Record<string, ReadonlyArray<readonly [number, number]>>;
  unefois?: string[];
  associes?: string[];
  cadence?: Record<string, number>;
}

type CharacterData = SpriteData | AtlasData;

interface ReadyCharacter {
  anims: Record<string, HTMLCanvasElement[]>;
  side: number;
  width: number;
  cellW: number;
  cellH: number;
  cadence: Record<string, number> | null;
  smooth?: boolean;
  grow?: number;
  points?: Record<string, unknown>;
  pointsImages?: Record<string, ReadonlyArray<readonly [number, number]>>;
  once?: Set<string>;
  linked?: string[];
}

interface HomeOptions {
  base?: string;
  word?: string;
  subtitle?: string;
  seed?: unknown;
  character?: string;
  typeface?: string;
  scenario?: string;
  onDone?: ((name: string) => void) | null;
  wordScale?: unknown;
  characterScale?: unknown;
  suffix?: string;
  motion?: string;
  intro?: boolean;
  data?: CharacterData;
}

export interface HomeScene {
  choice: { character: string; typeface: string; scenario: string | undefined };
  readonly duration: number;
  readonly scenario: string | null;
  ready: Promise<void>;
  play(name: string, opts?: { intro?: boolean }): void;
  pause(): void;
  resume(): void;
  replay(): void;
  seek(t: number, withIntro?: boolean): void;
  destroy(): void;
}

interface Landmarks {
  wordX: number;
  wordY: number;
  side: number;
  width: number;
  ground: number;
  socketX: number;
  socketY: number;
  underE: number;
  underL: number;
  underP: number;
  underI: number;
  underS: number;
  shootSpot: number;
  cutSpot: number;
  center: number;
  left: number;
  breathSpot: number;
  right: number;
  offLeft: number;
  offRight: number;
  [name: string]: number | undefined;
}

function position(R: Landmarks, x: string | number): number {
  return typeof x === "number" ? x : (R[x] ?? 0);
}

interface SceneState {
  R: Landmarks;
  act: Act;
  u: number;
  x: number;
  y: number;
  i: number;
  target: number;
  source: number;
}

interface PaintedImage {
  f: HTMLCanvasElement;
  cx: number;
  groundY: number;
  tl: number;
  size: number;
  smooth: boolean;
  tScene: number;
}

interface Pivot {
  img: PaintedImage;
  t0: number;
  type: "pivot" | "fondu";
}

interface Point {
  x: number;
  y: number;
}

interface Tints {
  ink: string;
  or: string;
  dull: string;
}

const EMPTY = ".";

const GLYPH_Z: Glyph = ["#####", "...#.", "..#..", ".#...", "#####"];

const NOMINAL_SIDE = 22;

const DEFAULT_WORD_SCALE = 1;
const DEFAULT_CHARACTER_SCALE = 0.78;

const CHARACTERS: readonly string[] = ["boite_or", "fantome", "flamme", "elpis"];

const LETTER_FALL = 0.55,
  LETTER_OFFSET = 0.16;

const ease = (u: number): number => 1 - Math.pow(1 - u, 3);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function drawChoice(seed?: unknown): { typeface: string; scenario: string; character: string } {
  const h = seed ? hash(String(seed)) : Math.floor(Math.random() * 4294967296);
  const scenarios = RANDOM_SCENARIOS;
  return {
    typeface: DEFAULT_TYPEFACE,
    scenario: scenarios[(h >>> 9) % scenarios.length] ?? "repos",
    character: CHARACTERS[(h >>> 18) % CHARACTERS.length] ?? "elpis",
  };
}

const _cache = new Map<string, Promise<ReadyCharacter>>();

function loadCharacter(base: string, name: string, data?: CharacterData): Promise<ReadyCharacter> {
  if (data) return _prepare(data, base, name);
  const key = base + name;
  let p = _cache.get(key);
  if (!p) {
    p = _prepare(null, base, name);
    _cache.set(key, p);
  }
  return p;
}

async function _prepare(data: CharacterData | null, base: string, name: string): Promise<ReadyCharacter> {
  const d: CharacterData =
    data || ((await (await fetch(`${base}${name}/source.json`)).json()) as CharacterData);
  if (d.format === "atlas") return _prepareAtlas(d, base, name);
  const pal: Record<string, readonly number[]> = Object.assign(
    { O: [250, 120, 55], D: [26, 11, 18], L: [252, 169, 81] },
    d.palette || {},
  );

  let top = 1e6,
    bottom = -1,
    left = 1e6,
    right = -1;
  for (const frames of Object.values(d.anims) as string[][][])
    for (const fr of frames)
      fr.forEach((row: string, y: number) =>
        [...row].forEach((c, x) => {
          if (c !== EMPTY) {
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }),
      );
  const h = bottom - top + 1,
    w = right - left + 1;

  const wide = d.cadre === "large";
  const side = wide ? h : Math.max(h, w);
  const lw = wide ? w : side,
    lh = side;
  const dy = wide ? 0 : (side - h) >> 1,
    dx = wide ? 0 : (side - w) >> 1;

  const anims: Record<string, HTMLCanvasElement[]> = {};
  for (const [anim, frames] of Object.entries(d.anims)) {
    anims[anim] = frames.map((fr) => {
      const c = document.createElement("canvas");
      c.width = lw;
      c.height = lh;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      const img = g.createImageData(lw, lh);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const ch = fr[top + y]?.[left + x] ?? EMPTY;
          const rgb = ch !== EMPTY ? pal[ch] : undefined;
          if (!rgb) continue;
          const i = ((dy + y) * lw + dx + x) * 4;
          img.data[i] = rgb[0] ?? 0;
          img.data[i + 1] = rgb[1] ?? 0;
          img.data[i + 2] = rgb[2] ?? 0;
          img.data[i + 3] = 255;
        }
      g.putImageData(img, 0, 0);
      return c;
    });
  }
  return { anims, side, width: lw, cellW: lw, cellH: lh, cadence: d.cadence || null };
}

async function _prepareAtlas(d: AtlasData, base: string, name: string): Promise<ReadyCharacter> {
  const img = new Image();
  img.src = `${base}${name}/${d.image}`;
  await img.decode();
  const [cw, ch] = d.case,
    color = d.colonnes;
  const cache = new Map<number, HTMLCanvasElement>();
  const slice = (i: number): HTMLCanvasElement => {
    let c = cache.get(i);
    if (!c) {
      c = document.createElement("canvas");
      c.width = cw;
      c.height = ch;
      (c.getContext("2d") as CanvasRenderingContext2D).drawImage(
        img,
        (i % color) * cw,
        Math.floor(i / color) * ch,
        cw,
        ch,
        0,
        0,
        cw,
        ch,
      );
      cache.set(i, c);
    }
    return c;
  };
  const anims: Record<string, HTMLCanvasElement[]> = {};
  for (const [a, idx] of Object.entries(d.anims)) anims[a] = idx.map(slice);
  return {
    anims,
    side: d.perso[1],
    width: d.perso[0],
    cellW: cw,
    cellH: ch,
    smooth: true,
    grow: Number(d.grandir) || 1,
    points: d.points || {},
    pointsImages: d.points_images || {},
    once: new Set(d.unefois || []),
    linked: d.associes || [],
    cadence: d.cadence || null,
  };
}

export function showHome(host: HTMLElement, options: HomeOptions = {}): HomeScene {
  const base = options.base ?? "./";

  const WORD = WORDS[String(options.word || "").toLowerCase()] || ELPIS_WORD;
  const subtitle = options.subtitle ?? "";

  const sort = drawChoice(options.seed);
  const auto = (v: string | undefined): boolean => !v || v === "auto";
  const characterName: string =
    (auto(options.character) ? sort.character : options.character) ?? sort.character;
  const typefaceKey = (auto(options.typeface) ? sort.typeface : options.typeface) ?? sort.typeface;
  const typeface: Typeface = TYPEFACES[typefaceKey] ?? (TYPEFACES["bloc"] as Typeface);
  const startName: string = (auto(options.scenario) ? sort.scenario : options.scenario) ?? sort.scenario;

  const onDoneCb = typeof options.onDone === "function" ? options.onDone : null;

  const count = (v: unknown, fallbackValue: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallbackValue;
  };
  const wordScale = count(options.wordScale, DEFAULT_WORD_SCALE, 0.4, 2);
  let characterScale = count(options.characterScale, DEFAULT_CHARACTER_SCALE, 0.3, 1.6);

  let GROUND_GAP = Math.round(NOMINAL_SIDE * characterScale) + 2;
  let SCENE_HEIGHT = LETTER_HEIGHT + GROUND_GAP;

  let ACTS: Act[] = [],
    DURATION = 0,
    currentName = "",
    currentHold = false;

  let character: ReadyCharacter | null = null;

  let mainCharacter: ReadyCharacter | null = null,
    wantedCharacter: string | null = null,
    sceneCharacter: string | null = null;

  let lastImage: PaintedImage | null = null,
    pivot: Pivot | null = null,
    tDraw = 0;
  const sceneCharacters = new Map<string, ReadyCharacter>();
  const currentCharacter = (): ReadyCharacter => character as ReadyCharacter;

  function applyCharacter(): void {
    if (!mainCharacter) return;
    character = (wantedCharacter && sceneCharacters.get(wantedCharacter)) || mainCharacter;
  }
  let flightAct: Act | null = null,
    renderedAct: Act | null = null,
    zzzAct: Act | null = null;
  let shots: Act[] = [],
    holsterAct: Act | null = null,
    refillAct: Act | null = null;
  let currentLoop = false,
    turn = 0;
  let sliceAct: Act | null = null,
    rejoinAct: Act | null = null,
    cutTarget = 1;

  let leaving = false,
    after: string | null = null;
  let endAnnounced = false;

  let originX: number | null = null;

  const REQUIRED_ANIM: Record<string, string> = { souffle: "feu", foudre: "eclair" };

  function holdableScenario(name: string): boolean {
    const need = REQUIRED_ANIM[name];

    return !need || !character || !!character.anims[need];
  }

  function setScenario(name: string, exitOf?: string, exitToKey?: string): void {
    if (!exitOf && !holdableScenario(name)) name = "pouvoir";
    let s: Scenario = SCENARIOS[name] ?? (SCENARIOS["vol"] as Scenario);
    currentName = SCENARIOS[name] ? name : "vol";

    if (exitOf) {
      const src = SCENARIOS[exitOf] as Scenario;
      s = {
        acts: (src.exitTo && exitToKey && src.exitTo[exitToKey]) || src.exit || [],
        character: src.character,
      };
      currentName = `${exitOf}:sortie`;
    }

    currentHold = !!s.hold;
    currentLoop = !!s.loop;

    host.dataset.scene = currentName;

    if (lastImage) lastImage.tScene = 0;
    pivot = null;
    sceneCharacter = s.character || null;
    wantedCharacter = sceneCharacter;
    applyCharacter();

    ACTS = s.acts.map((a) =>
      typeof a.target === "number" && a.target < 0 ? { ...a, target: WORD.length + a.target } : { ...a },
    );

    const m0 = ACTS[0];

    if (m0 && m0.walk && m0.speed && ACTS[1] && character) {
      const R = landmarks();
      const src = originX !== null ? originX : ACTS.some((a) => a.x) ? R.offLeft : R.underS;
      const target = position(R, m0.x ?? 0);
      const duration = Math.max(0.25, Math.abs(target - src) / m0.speed);
      const delta = duration - (ACTS[1]!.t - m0.t);
      for (let j = 1; j < ACTS.length; j++) ACTS[j]!.t += delta;
    }
    DURATION = ACTS[ACTS.length - 1]!.t;
    flightAct = ACTS.find((a) => a.takes) || null;
    renderedAct = ACTS.find((a) => a.putsBack) || null;
    zzzAct = ACTS.find((a) => a.zzz) || null;
    shots = ACTS.filter((a) => a.shot);
    holsterAct = ACTS.find((a) => a.holster) || null;
    refillAct = ACTS.find((a) => a.refill) || null;
    sliceAct = ACTS.find((a) => a.slice) || null;
    rejoinAct = ACTS.find((a) => a.rejoin) || null;

    if (sliceAct) cutTarget = (cutTarget + 1) % WORD.length;
    endAnnounced = false;
  }
  setScenario(startName);

  const LETTER_WIDTH = typeface.width,
    LETTER_GAP = typeface.gap;
  const WORD_WIDTH = WORD.length * LETTER_WIDTH + (WORD.length - 1) * LETTER_GAP;

  const SUFFIX = String(options.suffix || "");
  const SUFFIX_HEIGHT = LETTER_HEIGHT * 0.32;
  const SUFFIX_GAP = 2;
  const suffixFont = (px: number): string => `italic 700 ${px}px Georgia, "Times New Roman", serif`;
  let suffixWidth = 0;
  if (SUFFIX) {
    const m = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
    m.font = suffixFont(100);

    suffixWidth = (m.measureText(SUFFIX).width / 100) * (SUFFIX_HEIGHT / 0.5) + SUFFIX_GAP;
  }
  const TITLE_WIDTH = WORD_WIDTH + suffixWidth;

  const canvas = document.createElement("canvas");
  canvas.className = "accueil-toile";
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    t("shell:home.canvas_label", { word: `${WORD.join("")}${SUFFIX ? " " + SUFFIX : ""}` }),
  );
  host.appendChild(canvas);

  let caption = null;
  if (subtitle) {
    caption = document.createElement("p");
    caption.className = "accueil-soustitre";
    caption.textContent = subtitle;
    host.appendChild(caption);
  }

  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;

  const plain = {
    get matches(): boolean {
      return options.motion !== "always" && reducedMotion();
    },
  };

  let k = 8,
    width = 0,
    height = 0;

  let startTime = performance.now() / 1000,
    paused = false;
  let first = options.intro !== false;
  let loop: number | null = null,
    tPause = 0;
  let tints: Tints = { ink: "#262626", or: "#b88a3d", dull: "#615c52" };

  function readTints(): void {
    const s = getComputedStyle(host);
    const lu = (n: string, d: string): string => (s.getPropertyValue(n) || "").trim() || d;
    tints = {
      ink: lu("--cl-ink", "#262626"),
      or: lu("--cl-clay", "#b88a3d"),
      dull: lu("--cl-muted", "#615c52"),
    };
  }

  function resize(): void {
    const r = host.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    width = Math.max(1, Math.round(r.width));
    height = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    const comfortable = Math.min((width * 0.6) / TITLE_WIDTH, (height * 0.88) / SCENE_HEIGHT);

    const overflow = Math.min(width / TITLE_WIDTH, height / SCENE_HEIGHT);
    k = Math.max(2, Math.min(36, Math.floor(Math.min(comfortable * wordScale, overflow))));
  }

  function kCharacter(): number {
    const source = character ? character.side : NOMINAL_SIDE;

    const rel =
      mainCharacter && character !== mainCharacter
        ? ((character?.grow ?? 1) || 1) / (mainCharacter.grow || 1)
        : 1;
    if (character?.smooth) return ((k * characterScale * NOMINAL_SIDE) / source) * rel;
    return Math.max(1, Math.round((k * characterScale * NOMINAL_SIDE) / source));
  }

  function landmarks(): Landmarks {
    const wordX = Math.round((width / k - TITLE_WIDTH) / 2);
    const wordY = Math.round((height / k - SCENE_HEIGHT) / 2);

    const side = character ? (character.side * kCharacter()) / k : NOMINAL_SIDE * characterScale;

    const charWidth = character ? (character.width * kCharacter()) / k : side;
    const step = LETTER_WIDTH + LETTER_GAP;
    const under = (n: number): number => wordX + n * step + LETTER_WIDTH / 2;
    const N = WORD.length;
    return {
      wordX,
      wordY,
      side,
      width: charWidth,
      ground: wordY + SCENE_HEIGHT,
      socketX: wordX + (N - 1) * step,
      socketY: wordY,
      underE: under(0),
      underL: under(1),
      underP: under(Math.min(2, N - 1)),
      underI: under(Math.max(0, N - 2)),
      underS: under(N - 1),

      shootSpot: Math.max(charWidth * 0.55, wordX - charWidth * 0.9),

      cutSpot: under(cutTarget) - charWidth * 0.32,
      center: wordX + WORD_WIDTH / 2,
      left: wordX - charWidth * 0.35,

      breathSpot: Math.max(charWidth * 0.6, wordX - charWidth * 1.15),

      right: Math.min(wordX + WORD_WIDTH + charWidth * 0.35, width / k - charWidth * 0.6),
      offLeft: -charWidth,
      offRight: width / k + charWidth,
    };
  }

  function anim(prefs: readonly string[]): string {
    const anims = currentCharacter().anims;
    for (const a of prefs) if (anims[a]) return a;
    return Object.keys(anims)[0] ?? "idle";
  }

  function state(t: number): SceneState {
    const R = landmarks();
    let i = 0;
    while (i + 1 < ACTS.length && ACTS[i + 1]!.t <= t) i++;
    const act = ACTS[i] as Act,
      next = ACTS[i + 1] || act;
    const duration = Math.max(0.001, next.t - act.t);
    const u = Math.min(1, (t - act.t) / duration);

    let target: number | null = act.x ? position(R, act.x) : null;
    let source: number | null = act.from ? (R[act.from] ?? 0) : null;
    if (target === null) {
      target = source = lastTarget(i, R);
    } else if (source === null) {
      source = lastTarget(i - 1, R);
    }
    const x = source + (target - source) * (act.x ? u : 1);

    const aims = (a: Act | undefined): number => (a && a.aim ? aimHeight(R) : 0);
    const y = act.jump
      ? -act.jump * 4 * u * (1 - u)
      : aims(ACTS[i - 1]) + (aims(act) - aims(ACTS[i - 1])) * ease(u);

    return { R, act, u, x, y, i, target, source };
  }

  function aimHeight(R: Landmarks): number {
    return R.wordY + LETTER_HEIGHT * 0.5 + R.side * 0.58 - R.ground;
  }

  function breathTip(t: number, R: Landmarks): number {
    const j = ACTS.findIndex((a) => a.sweep);
    if (j < 0 || t < ACTS[j]!.t) return -Infinity;
    const end = ACTS[j + 1] ? ACTS[j + 1]!.t : ACTS[j]!.t + 2.4;
    const u = Math.min(1, (t - ACTS[j]!.t) / Math.max(0.001, end - ACTS[j]!.t));

    return R.wordX - LETTER_WIDTH * 0.6 + (WORD_WIDTH + LETTER_WIDTH * 1.4) * Math.min(1, u * 1.15);
  }

  function lastTarget(i: number, R: Landmarks): number {
    for (let j = i; j >= 0; j--) {
      const xj = ACTS[j]!.x;
      if (xj) return position(R, xj);
    }

    if (originX !== null) return originX;
    return ACTS.some((a) => a.x) ? R.offLeft : R.underS;
  }

  function actAnim(e: SceneState): readonly string[] {
    if (!e.act.walk) return e.act.anim || ["idle"];
    if (Math.abs(e.target - e.source) < 0.5) return ["idle"];
    return e.target < e.source ? ["run-left", "running", "idle"] : ["run-right", "running", "idle"];
  }

  const FALL = 0.45,
    RETURN_TIME = 0.75;

  function flownLetter(t: number, e: SceneState): Point | null {
    if (!renderedAct) return null;

    const tGrab = flightAct ? flightAct.t + (flightAct.takeDelay ?? 0.55) : 0;
    const tRendered = renderedAct.returns ? renderedAct.t : renderedAct.t + 0.55;
    if (t < tGrab || t >= tRendered + RETURN_TIME) return null;

    const inFront = flightAct && flightAct.side === "droite";
    const groundX = inFront
      ? e.x - LETTER_WIDTH / 2 + e.R.width * 0.59
      : e.x - LETTER_WIDTH / 2 - e.R.width * 0.59;
    const groundY = e.R.ground - LETTER_HEIGHT;

    if (flightAct && t < tGrab + FALL) {
      const u = (t - tGrab) / FALL;
      return {
        x: e.R.socketX + (groundX - e.R.socketX) * u,
        y: e.R.socketY + (groundY - e.R.socketY) * u * u,
      };
    }
    if (t < tRendered) return { x: groundX, y: groundY };

    if (renderedAct.returns) {
      const u = Math.min(1, (t - tRendered) / LETTER_FALL);
      return { x: e.R.socketX, y: e.R.socketY - (1 - ease(u)) * (LETTER_HEIGHT + 6) };
    }
    const u = ease((t - tRendered) / RETURN_TIME);
    return { x: groundX + (e.R.socketX - groundX) * u, y: groundY + (e.R.socketY - groundY) * u };
  }

  function glyph(typefaceRows: Glyph, x: number, y: number, color: string, scale = 1): void {
    const c = k * scale;
    ctx.fillStyle = color;
    typefaceRows.forEach((row, dy) => {
      let start = -1;
      for (let dx = 0; dx <= row.length; dx++) {
        const full = row[dx] === "#";
        if (full && start < 0) start = dx;
        if (!full && start >= 0) {
          ctx.fillRect(
            Math.round(x * k + start * c),
            Math.round(y * k + dy * c),
            Math.round((dx - start) * c),
            Math.round(c),
          );
          start = -1;
        }
      }
    });
  }

  function letter(c: string, x: number, y: number, tint?: string | null, withoutGold?: boolean): void {
    glyph(typeface.glyphs[c] as Glyph, x, y, tint || tints.ink);

    if (typeface.highlights && !withoutGold) glyph(typeface.highlights[c] as Glyph, x, y, tints.or);
  }

  function slot(x: number, y: number): void {
    ctx.fillStyle = tints.or;
    ctx.globalAlpha = 0.45;
    for (let dy = 0; dy < LETTER_HEIGHT; dy++)
      for (let dx = 0; dx < LETTER_WIDTH; dx++) {
        const edge = dx === 0 || dy === 0 || dx === LETTER_WIDTH - 1 || dy === LETTER_HEIGHT - 1;
        if (edge && (dx + dy) % 2 === 0)
          ctx.fillRect(Math.round((x + dx) * k), Math.round((y + dy) * k), Math.round(k), Math.round(k));
      }
    ctx.globalAlpha = 1;
  }

  function tiltedSprite(animName: string, cx: number, groundY: number, t: number, tilt: number): void {
    const frames = currentCharacter().anims[animName];
    if (!frames || !frames.length) return;
    const rate = cadence(animName) / 1000;
    const f = frames[Math.floor(Math.max(0, t) / rate) % frames.length] as HTMLCanvasElement;
    const size = Math.round(currentCharacter().cellH * kCharacter());
    const tl = Math.round(currentCharacter().cellW * kCharacter());
    const gx = cx * k - tl / 2,
      gy = groundY * k - size;
    ctx.imageSmoothingEnabled = !!currentCharacter().smooth;
    const B = 12;
    for (let i = 0; i < B; i++) {
      const sA = Math.round((i * f.height) / B);
      const sB = Math.round(((i + 1) * f.height) / B);
      const dA = Math.round(gy + (i * size) / B);
      const dB = Math.round(gy + ((i + 1) * size) / B);
      const u = 1 - i / (B - 1);
      const dx = Math.round(tilt * u * k);
      ctx.drawImage(f, 0, sA, f.width, sB - sA, Math.round(gx) + dx, dA, tl, dB - dA);
    }
    ctx.imageSmoothingEnabled = false;
  }

  let currentMouth: Point | null = null;

  const PIVOT_DURATION = 0.3;

  function frameIndex(animName: string, t: number, n: number): number {
    const i = Math.floor(Math.max(0, t) / (cadence(animName) / 1000));

    return currentCharacter().once?.has(animName) ? Math.min(n - 1, i) : i % n;
  }

  function sprite(animName: string, cx: number, groundY: number, t: number, scaleX = 1): void {
    const frames = currentCharacter().anims[animName];
    currentMouth = null;
    if (!frames || !frames.length) return;
    const idx = frameIndex(animName, t, frames.length);
    const f = frames[idx] as HTMLCanvasElement;
    const kp = kCharacter();
    const pts = currentCharacter().pointsImages?.[animName];
    if (pts && pts[idx])
      currentMouth = {
        x: cx - (currentCharacter().cellW * kp) / 2 / k + (pts[idx][0] * kp) / k,
        y: groundY - (currentCharacter().cellH * kp) / k + (pts[idx][1] * kp) / k,
      };
    const size = Math.round(currentCharacter().cellH * kp);
    const tl = Math.round(currentCharacter().cellW * kp);
    if (currentCharacter().smooth) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
    }
    const lx = Math.max(1, Math.round(tl * scaleX));
    ctx.drawImage(f, Math.round(cx * k - lx / 2), Math.round(groundY * k - size), lx, size);
    ctx.imageSmoothingEnabled = false;

    lastImage = {
      f,
      cx,
      groundY,
      tl,
      size,
      smooth: !!currentCharacter().smooth,
      tScene: tDraw,
    };
  }

  function zzz(t: number, e: SceneState): void {
    if (!zzzAct) return;

    const end = ACTS[ACTS.indexOf(zzzAct) + 1]?.t ?? Infinity;
    if (t < zzzAct.t || t >= end) return;
    const head = { x: e.x - e.R.side * 0.1, y: e.R.ground - e.R.side };
    for (let n = 0; n * 1.4 < t - zzzAct.t; n++) {
      const age = t - zzzAct.t - n * 1.4;
      if (age > 2.6) continue;
      const u = age / 2.6;
      ctx.globalAlpha = Math.min(1, (1 - u) * 1.7) * 0.8;
      glyph(GLYPH_Z, head.x - u * 8, head.y - 2 - u * 12, tints.dull, 0.55 + u * 0.75);
      ctx.globalAlpha = 1;
    }
  }

  function cadence(animName: string): number {
    const p = character?.cadence?.[animName];
    return p || CADENCE[animName] || 160;
  }

  function characterPower(): string | null {
    if (!character) return null;
    if (currentCharacter().anims.eclair) return "eclair";
    if (currentCharacter().anims.feu) return "feu";
    if (currentCharacter().anims.espoir) return "espoir";
    return null;
  }

  function pixel(x: number, y: number, color: string): void {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x * k), Math.round(y * k), Math.round(k), Math.round(k));
  }

  function brokenStroke(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    n: number,
    phase: number,
    color: string,
    thick: number,
  ): void {
    const dx = x1 - x0,
      dy = y1 - y0;
    const lg = Math.hypot(dx, dy) || 1;
    const nx = -dy / lg,
      ny = dx / lg;
    let px = x0,
      py = y0;
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const ec = (1 - u) * 3.2 * Math.sin(phase + i * 2.3) * (i % 2 ? 1 : -0.7);
      const qx = x0 + dx * u + nx * ec,
        qy = y0 + dy * u + ny * ec;
      const step = Math.ceil(Math.hypot(qx - px, qy - py));
      for (let j = 0; j <= step; j++) {
        const cx = px + ((qx - px) * j) / step,
          cy = py + ((qy - py) * j) / step;
        for (let w = 0; w < thick; w++) pixel(cx + w, cy, color);
      }
      px = qx;
      py = qy;
    }
  }

  function struckLetters(t: number): Set<number> {
    const n = Math.floor(t * 3.2);
    return new Set([n % WORD.length, (n * 3 + 2) % WORD.length]);
  }

  function strike(t: number, e: SceneState, R: Landmarks, struck: Set<number>): void {
    const head = { x: e.x, y: R.ground + e.y - R.side * 0.85 };
    let i = 0;
    for (const n of struck) {
      const target = {
        x: R.wordX + n * (LETTER_WIDTH + LETTER_GAP) + LETTER_WIDTH / 2,
        y: R.wordY + LETTER_HEIGHT,
      };
      const ph = t * 9 + i * 2.1;

      brokenStroke(head.x, head.y, target.x, target.y, 6, ph, "#ffe24a", 2);
      brokenStroke(head.x, head.y, target.x, target.y, 6, ph + 0.6, "#ffffff", 1);

      for (let d = -2; d <= 2; d++) {
        pixel(target.x + d, target.y, "#fffbe6");
        pixel(target.x, target.y + d, "#fffbe6");
      }
      i++;
    }
  }

  function ignite(t: number, e: SceneState, R: Landmarks, struck: Set<number>): void {
    for (const n of struck) {
      const x0 = R.wordX + n * (LETTER_WIDTH + LETTER_GAP);
      for (let c = 0; c < LETTER_WIDTH; c += 2) {
        const h = 4 + 6 * Math.abs(Math.sin(t * 6 + n + c * 0.7));
        for (let j = 0; j < h; j++) {
          const u = j / h;
          const dx = Math.sin(t * 7 + c + j * 0.5) * 1.6 * u;
          const color = u > 0.72 ? "#e23e1c" : u > 0.35 ? "#ffa824" : "#fff6be";
          pixel(x0 + c + dx, R.wordY + LETTER_HEIGHT - j, color);
        }
      }
    }
  }

  function bloom(t: number, e: SceneState): Set<number> {
    const n = Math.floor((t - e.act.t) * 3.4);
    const s = new Set<number>();
    for (let i = 0; i <= n && i < WORD.length; i++) s.add(i);
    return s;
  }

  function irradiate(t: number, e: SceneState, R: Landmarks, struck: Set<number>): void {
    for (const n of struck) {
      const x0 = R.wordX + n * (LETTER_WIDTH + LETTER_GAP);
      for (let c = 1; c < LETTER_WIDTH; c += 3) {
        const h = 2 + 3 * Math.abs(Math.sin(t * 3 + n * 1.7 + c));
        for (let j = 0; j < h; j++) {
          const u = j / h;
          pixel(
            x0 + c + Math.sin(t * 2.4 + c) * u,
            R.wordY + LETTER_HEIGHT - j,
            u > 0.6 ? "#f0d089" : "#fff6d8",
          );
        }
      }
    }
  }

  function breatheOut(
    t: number,
    e: SceneState,
    R: Landmarks,
    index: number,
    force: number,
    kind: string,
  ): void {
    const hot: readonly [string, string, string] =
      kind === "feu" ? ["#fff6c8", "#ffa824", "#e23e1c"] : ["#ffffff", "#ffe24a", "#8fd0ff"];
    const mouth = { x: e.x + 1.5, y: R.ground + e.y - R.side * 0.92 };
    const target = {
      x: R.wordX + index * (LETTER_WIDTH + LETTER_GAP) + LETTER_WIDTH / 2,
      y: R.wordY + LETTER_HEIGHT * 0.6,
    };
    const N = 26;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const px = mouth.x + (target.x - mouth.x) * u;
      const py = mouth.y + (target.y - mouth.y) * u;

      const width = (0.8 + 5.4 * u) * force;
      const wave = Math.sin(t * 13 + i * 0.7) * 1.3 * u;
      for (let d = -width; d <= width; d += 0.5) {
        const r = Math.abs(d) / (width || 1);
        pixel(px + wave + d * 0.35, py + d, r < 0.34 ? hot[0] : r < 0.72 ? hot[1] : hot[2]);
      }
    }
  }

  function embers(c: string, x: number, y: number, t: number, force: number): void {
    const g = typeface.glyphs[c] as Glyph;
    for (let dy = 0; dy < g.length; dy++)
      for (let dx = 0; dx < (g[dy]?.length ?? 0); dx++) {
        if (g[dy]?.[dx] !== "#") continue;

        const v = Math.sin(dx * 2.7 + dy * 1.9 + t * 5.5) * Math.sin(dy * 3.1 - dx * 1.3 + t * 3.7);
        if (v > 0.92 - force * 0.28) pixel(x + dx, y + dy, v > 0.985 ? "#ffcf6e" : "#c4441a");
      }
  }

  function horizontalBreath(
    t: number,
    R: Landmarks,
    muzzle: Point,
    tip: number,
    force: number,
    power: string | null,
  ): void {
    const C: readonly [string, string, string, string] =
      power === "feu"
        ? ["#fffdf0", "#ffd645", "#ff8a1e", "#d8380f"]
        : power === "eclair"
          ? ["#ffffff", "#ffe24a", "#bfe8ff", "#6fb8f0"]
          : ["#fffdf0", "#ffe9b0", "#e8c374", "#b88a3d"];
    if (force <= 0.01 || tip <= muzzle.x) return;
    const long = tip - muzzle.x;
    const N = Math.max(8, Math.round(long * 1.6));
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const x = muzzle.x + long * u;

      const ep = force * (0.9 + 6.6 * Math.sin(Math.pow(u, 0.7) * Math.PI * 0.94));
      const wavy = Math.sin(t * 8.5 + u * 6.5) * 1.7 * u + Math.sin(t * 19 - u * 13) * 0.7 * u;
      for (let d = -ep; d <= ep; d += 0.5) {
        const r = Math.abs(d) / (ep || 1);

        if (r > 0.78 + 0.22 * Math.sin(t * 23 + i * 1.9 + d * 1.3)) continue;
        pixel(x, muzzle.y + wavy + d, r < 0.26 ? C[0] : r < 0.52 ? C[1] : r < 0.8 ? C[2] : C[3]);
      }

      if (i % 7 === 3) {
        const h = (2 + 5 * Math.abs(Math.sin(t * 6 + i))) * force;
        for (let j = 0; j < h; j++)
          pixel(
            x + Math.sin(t * 9 + j * 0.8 + i) * j * 0.32,
            muzzle.y + wavy - ep * 0.7 - j,
            j > h * 0.6 ? C[3] : C[1],
          );
      }
    }

    for (let n = 0; n < 10; n++) {
      const a = (t * 1.7 + n * 0.37) % 1;
      pixel(
        muzzle.x + long * (0.55 + a * 0.6),
        muzzle.y + Math.sin(t * 5 + n * 2.3) * (3 + a * 7),
        a > 0.6 ? C[3] : C[1],
      );
    }
  }

  function half(rows: Glyph, top: boolean): Glyph {
    const L = rows[0]?.length ?? 0;
    return rows.map((l, y) =>
      [...l]
        .map((ch, x) => {
          const above = y < 8 - 0.55 * (x - L / 2);
          return ch === "#" && above === top ? "#" : ".";
        })
        .join(""),
    );
  }

  function slash(c: string, n: number, x: number, t: number, R: Landmarks): boolean {
    const cut = sliceAct as Act;
    const tCut = cut.t + (cut.slice?.delay || 0.3);
    if (t < tCut) return false;
    const tRejoin = rejoinAct ? rejoinAct.t : Infinity;
    if (t >= tRejoin) {
      const u = Math.min(1, (t - tRejoin) / LETTER_FALL);
      if (u >= 1) return false;
      letter(c, x, R.wordY - (1 - ease(u)) * (LETTER_HEIGHT + 6));
      return true;
    }
    slot(x, R.wordY);
    const dt = t - tCut;
    const g = typeface.glyphs[c] as Glyph;
    for (const top of [true, false]) {
      const rows = half(g, top);
      const ranks = rows.map((l, i) => (l.includes("#") ? i : -1)).filter((i) => i >= 0);
      if (!ranks.length) continue;
      const bottom = Math.max(...ranks);

      const slide = top ? Math.min(1, dt / 0.15) : 0;
      const fall = Math.max(0, dt - (top ? 0.15 : 0.05));
      const ground = R.ground - R.wordY - bottom - 1;
      const dy = Math.min(ground, 30 * fall * fall) + slide * 0.8;
      const dx = (top ? 1.2 * slide + 2.2 : -1.2) * Math.min(1, dt * 2);
      glyph(rows, x + dx, R.wordY + dy, tints.ink);
      if (typeface.highlights)
        glyph(half(typeface.highlights[c] as Glyph, top), x + dx, R.wordY + dy, tints.or);
    }

    if (dt < 0.16) {
      const L = LETTER_WIDTH;
      for (let xx = -1; xx <= L; xx += 0.5) {
        const yy = 8 - 0.55 * (xx - L / 2);
        pixel(x + xx, R.wordY + yy, dt < 0.08 ? "#fff6f0" : "#ff3b2f");
      }
    }
    return true;
  }

  function targetOf(a: Act): number {
    return (((a.shot!.target + turn) % WORD.length) + WORD.length) % WORD.length;
  }

  function holeCell(c: string, gx: number, gy: number): [number, number] {
    const g = typeface.glyphs[c] as Glyph;
    let best: [number, number] = [gx, gy],
      d = 1e9;
    g.forEach((l, y) =>
      [...l].forEach((ch, x) => {
        const dd = (x - gx) ** 2 + (y - gy) ** 2;
        if (ch === "#" && dd < d) {
          d = dd;
          best = [x, y];
        }
      }),
    );
    return best;
  }

  function holes(n: number, c: string, x: number, y: number, t: number): void {
    let size = 1;
    if (refillAct && t >= refillAct.t) size = Math.max(0, 1 - (t - refillAct.t) / 1.2);
    if (size <= 0) return;
    const g = typeface.glyphs[c] as Glyph;
    const full = (gx: number, gy: number): boolean => g[gy]?.[gx] === "#";
    for (const a of shots) {
      const shot = a.shot as NonNullable<Act["shot"]>;
      if (targetOf(a) !== n || t < a.t + 0.07) continue;
      const [gx, gy] = holeCell(c, shot.hole[0], shot.hole[1]);

      if (size > 0.6) {
        ctx.globalAlpha = 0.85;
        const edge: ReadonlyArray<readonly [number, number]> = [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
          [0, -2],
          [2, 0],
          [0, 2],
          [-2, 0],
        ];
        for (const [dx, dy] of edge) if (full(gx + dx, gy + dy)) pixel(x + gx + dx, y + gy + dy, "#9c8a78");
        ctx.globalAlpha = 1;
      }

      ctx.globalCompositeOperation = "destination-out";
      const cross: ReadonlyArray<readonly [number, number]> =
        size > 0.35
          ? [
              [0, 0],
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ]
          : [[0, 0]];
      for (const [dx, dy] of cross) pixel(x + gx + dx, y + gy + dy, "#000");
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function shotEffects(t: number, e: SceneState, R: Landmarks): void {
    const mouth = currentMouth || { x: e.x + R.width * 0.44, y: R.ground + e.y - R.side * 0.55 };
    for (const a of shots) {
      const age = t - a.t;
      if (age < 0 || age > 1.2) continue;
      const m = targetOf(a);
      const shot = a.shot as NonNullable<Act["shot"]>;
      const [gx, gy] = holeCell(WORD[m] ?? "", shot.hole[0], shot.hole[1]);
      const impact = { x: R.wordX + m * (LETTER_WIDTH + LETTER_GAP) + gx + 0.5, y: R.wordY + gy + 0.5 };
      const dir = Math.atan2(impact.y - mouth.y, impact.x - mouth.x);
      if (age < 0.09) {
        const r = 1 + 2.6 * (1 - age / 0.09);
        for (let d = -r; d <= r; d += 0.5) {
          pixel(mouth.x + Math.cos(dir) * (d + r), mouth.y + Math.sin(dir) * (d + r), "#ffd23f");
          pixel(mouth.x - Math.sin(dir) * d * 0.6, mouth.y + Math.cos(dir) * d * 0.6, "#ffb02e");
        }
        pixel(mouth.x, mouth.y, "#fff6d0");
      }
      if (age < 0.07) {
        const lg = Math.hypot(impact.x - mouth.x, impact.y - mouth.y);
        for (let i = 0; i <= lg; i += 0.8) {
          const u = i / lg;
          pixel(mouth.x + (impact.x - mouth.x) * u, mouth.y + (impact.y - mouth.y) * u, "#fff1b0");
        }
      }
      if (age >= 0.07 && age < 0.8) {
        const u = age - 0.07;
        for (let q = 0; q < 6; q++) {
          const vx = Math.cos(q * 1.05 + m) * 9,
            vy = -6 - (q % 3) * 3;
          pixel(impact.x + vx * u, impact.y + vy * u + 22 * u * u, q % 2 ? tints.ink : tints.or);
        }
      }
    }

    const last = shots[shots.length - 1];
    const end = holsterAct ? holsterAct.t : Infinity;
    if (currentMouth && last && t > last.t + 0.2 && t < end) {
      ctx.globalAlpha = 0.5;
      for (let q = 0; q < 5; q++) {
        const age = ((t - last.t) * 0.8 + q * 0.2) % 1;
        pixel(mouth.x + Math.sin(age * 5 + q) * 1.2, mouth.y - age * 7, age > 0.5 ? "#b3aca2" : "#7d746a");
      }
      ctx.globalAlpha = 1;
    }
  }

  function aura(t: number, e: SceneState, R: Landmarks, force: number): void {
    const cx = e.x,
      cy = R.ground + e.y - R.side * 0.45;
    for (let n = 0; n < 5; n++) {
      const ph = t * 3.4 + n * 1.256;
      const rx = R.width * (0.55 + 0.12 * Math.sin(t * 5 + n)) * force;
      const ry = rx * 0.62;
      let px = cx + Math.cos(ph) * rx,
        py = cy + Math.sin(ph) * ry;
      for (let i = 1; i <= 5; i++) {
        const a = ph + i * 0.34;
        const qx = cx + Math.cos(a) * rx + Math.sin(t * 27 + i * 3.1) * 1.4;
        const qy = cy + Math.sin(a) * ry + Math.cos(t * 31 + i * 2.3) * 1.1;
        const step = Math.ceil(Math.hypot(qx - px, qy - py));
        for (let j = 0; j <= step; j++)
          pixel(px + ((qx - px) * j) / step, py + ((qy - py) * j) / step, i % 2 ? "#ffe24a" : "#ffffff");
        px = qx;
        py = qy;
      }
    }
  }

  function smoke(t: number, R: Landmarks, index: number): void {
    const x0 = R.wordX + index * (LETTER_WIDTH + LETTER_GAP) + LETTER_WIDTH / 2;
    ctx.globalAlpha = 0.55;
    for (let n = 0; n < 7; n++) {
      const age = (t * 0.75 + n * 0.3) % 1;
      const y = R.wordY - 1 - age * 16;
      const dx = Math.sin(age * 4.2 + n * 2.1) * (1.5 + age * 6);

      const r = 1.4 + age * 3.2;
      for (let a = -r; a <= r; a += 0.6)
        for (let b = -r; b <= r; b += 0.6)
          if (a * a + b * b <= r * r) pixel(x0 + dx + a, y + b, age > 0.6 ? "#b3aca2" : "#7d746a");
    }
    ctx.globalAlpha = 1;
  }

  function chargeUp(t: number, e: SceneState, R: Landmarks, u: number): void {
    const cx = e.x,
      cy = R.ground + e.y - R.side * 0.5;
    for (let n = 0; n < 9; n++) {
      const ang = n * 0.7 + t * 2.2;
      const d = (1 - ((t * 1.6 + n * 0.31) % 1)) * R.side * 1.5 * (0.4 + u);
      const px = cx + Math.cos(ang) * d,
        py = cy + Math.sin(ang) * d * 0.8;
      pixel(px, py, n % 2 ? "#ffe24a" : "#ffffff");
      pixel(px + 1, py, "#ffe24a");
    }
  }

  function thunderEffect(t: number, e: SceneState, R: Landmarks, index: number, u: number): void {
    const x = R.wordX + index * (LETTER_WIDTH + LETTER_GAP) + LETTER_WIDTH / 2;
    const bottom = R.wordY + LETTER_HEIGHT * 0.5;
    const ph = Math.floor(t * 24);

    const layers: Array<[number, string]> = [
      [1.9, "#bfe8ff"],
      [1.0, "#ffe24a"],
      [0.45, "#ffffff"],
    ];
    for (const [ep, color] of layers) {
      let px = x,
        py = -2;
      for (let i = 1; i <= 9; i++) {
        const v = i / 9;
        const qx = x + Math.sin(ph * 1.7 + i * 2.3) * 3.4 * (1 - v * 0.6);
        const qy = -2 + (bottom + 2) * v;
        const step = Math.ceil(Math.hypot(qx - px, qy - py));
        for (let j = 0; j <= step; j++) {
          const ax = px + ((qx - px) * j) / step;
          const ay = py + ((qy - py) * j) / step;
          for (let w = -ep * u; w <= ep * u; w += 0.5) pixel(ax + w, ay, color);
        }
        px = qx;
        py = qy;
      }
    }
  }

  function whiteFlash(alpha: number): void {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  function draw(t: number): void {
    ctx.clearRect(0, 0, width, height);
    if (!character) return;
    tDraw = t;

    {
      let i = 0;
      while (i + 1 < ACTS.length && ACTS[i + 1]!.t <= t) i++;
      const wanted = ACTS[i] && "perso" in ACTS[i]! ? (ACTS[i]!.character ?? null) : sceneCharacter;
      if (wanted !== wantedCharacter) {
        const tr = ACTS[i] && (ACTS[i]!.pivot ? "pivot" : ACTS[i]!.fade ? "fondu" : null);
        if (tr && lastImage && t - lastImage.tScene >= 0 && t - lastImage.tScene < 0.25)
          pivot = { img: lastImage, t0: t, type: tr };
        wantedCharacter = wanted;
        applyCharacter();
      }
    }
    const e = state(t);
    const R = e.R;
    const volley = flownLetter(t, e);

    const power = e.act.burst ? characterPower() : null;

    const struck = !power ? null : power === "espoir" ? bloom(t, e) : struckLetters(t);

    const breathActive = e.act.breath ? characterPower() : null;

    function electrifiedOf(n: number): number {
      let hot = 0;
      for (const a of ACTS) {
        if (a.target !== n || t < a.t) continue;
        if (a.thunder) hot = Math.max(hot, 1 - (t - a.t) / 1.6);
        else if (a.afterglow) hot = Math.max(hot, 0.45 - (t - a.t) / 3);
      }
      return Math.max(0, hot);
    }

    const tip = breathTip(t, R);

    const burningScenario = characterPower() === "feu" && ACTS.some((a) => a.breath || a.sweep);

    function reached(n: number): number {
      if (tip <= -1e8) return 0;
      const xg = R.wordX + n * (LETTER_WIDTH + LETTER_GAP);
      return Math.max(0, Math.min(1, (tip - xg) / (LETTER_WIDTH * 0.75)));
    }
    function burnOf(n: number): number {
      if (!burningScenario) return 0;
      if (tip > -1e8) return reached(n);
      if (e.act.target !== n) return 0;
      return e.act.breath ? Math.min(1, (t - e.act.t) / 1.9) : characterPower() ? 1 : 0;
    }

    WORD.forEach((c, n) => {
      let x = R.wordX + n * (LETTER_WIDTH + LETTER_GAP);
      if (n === WORD.length - 1 && volley) {
        slot(x, R.wordY);
        return;
      }
      if (sliceAct && n === cutTarget && slash(c, n, x, t, R)) return;

      for (const a of shots)
        if (targetOf(a) === n && t >= a.t + 0.07 && t < a.t + 0.27) x += Math.floor(t * 30) % 2 ? 1 : -1;
      let y = R.wordY,
        alpha = 1;
      if (first) {
        const t0 = n * LETTER_OFFSET;
        if (t < t0) return;
        const u = Math.min(1, (t - t0) / LETTER_FALL);
        y = R.wordY - (1 - ease(u)) * (LETTER_HEIGHT + 6);
        alpha = Math.min(1, u * 2.2);
      }

      const golden = !burningScenario && !!characterPower() && reached(n) > 0.25;
      const grab = golden || (struck && struck.has(n));

      if (grab && power !== "espoir") y += (Math.floor(t * 22) + n) % 2 ? -1 : 1;
      const burn = burnOf(n);
      const cooked = burn > 0.08;

      const zap = electrifiedOf(n);
      if (zap > 0.02) {
        x += Math.round(Math.sin(t * 47 + n) * 2 * zap);
        y += Math.round(Math.cos(t * 53) * 2 * zap);
      }
      ctx.globalAlpha = alpha;
      letter(
        c,
        x,
        y,
        cooked ? "#241d18" : zap > 0.55 ? "#fff0b4" : zap > 0.12 ? "#ffe24a" : grab ? tints.or : null,
        cooked || zap > 0.12,
      );
      if (cooked) embers(c, x, y, t, 1 - burn * 0.55);
      if (zap > 0.05) embers(c, x, y, t * 2.4, 0.35 + zap * 0.5);
      ctx.globalAlpha = 1;
      holes(n, c, x, y, t);
    });

    drawSuffix(R, t);

    zzz(t, e);
    if (volley) {
      const latest = WORD[WORD.length - 1] ?? "";
      glyph(typeface.glyphs[latest] as Glyph, volley.x, volley.y, tints.ink);
      if (typeface.highlights) glyph(typeface.highlights[latest] as Glyph, volley.x, volley.y, tints.or);
    }
    if (e.act.rear) {
      const p = e.act.breath ? e.act.rear * Math.min(1, e.u * 4) : e.act.rear * e.u;
      tiltedSprite(anim(actAnim(e)), e.x, R.ground + e.y, t - e.act.t, p);
    } else {
      const u = pivot ? (t - pivot.t0) / PIVOT_DURATION : 1;
      if (pivot && pivot.type === "fondu" && u >= 0 && u < 1) {
        const p = pivot.img;
        ctx.globalAlpha = 1 - u;
        ctx.imageSmoothingEnabled = p.smooth;
        ctx.drawImage(p.f, Math.round(p.cx * k - p.tl / 2), Math.round(p.groundY * k - p.size), p.tl, p.size);
        ctx.globalAlpha = u;
        sprite(anim(actAnim(e)), e.x, R.ground + e.y, t - e.act.t);
        ctx.globalAlpha = 1;
      } else if (pivot && pivot.type === "pivot" && u >= 0 && u < 0.5) {
        const p = pivot.img,
          lx = Math.max(1, Math.round(p.tl * (1 - 2 * u)));
        ctx.imageSmoothingEnabled = p.smooth;
        ctx.drawImage(p.f, Math.round(p.cx * k - lx / 2), Math.round(p.groundY * k - p.size), lx, p.size);
        ctx.imageSmoothingEnabled = false;
      } else {
        if (pivot && (u >= 1 || u < 0)) pivot = null;
        sprite(
          anim(actAnim(e)),
          e.x,
          R.ground + e.y,
          t - e.act.t,
          pivot && pivot.type === "pivot" ? Math.max(0.02, 2 * u - 1) : 1,
        );
      }
    }

    if (breathActive) {
      const f = Math.min(1, e.u * 5) * Math.min(1, (1 - e.u) * 4 + 0.35);
      breatheOut(t, e, R, e.act.target ?? 0, f, breathActive);
    }
    if (e.act.sweep && characterPower()) {
      const muzzle = { x: e.x + R.width * 0.4, y: R.ground + e.y - R.side * 0.58 };
      const f = Math.min(1, e.u * 6) * Math.min(1, (1 - e.u) * 5 + 0.3);
      horizontalBreath(t, R, muzzle, tip, f, characterPower());
    }
    if (e.act.smoke) {
      if (tip > -1e8)
        WORD.forEach((_, n) => {
          if (burnOf(n) > 0.5 && n % 2 === 0) smoke(t, R, n);
        });
      else smoke(t, R, e.act.target ?? 0);
    }
    if (shots.length) shotEffects(t, e, R);
    if (e.act.charging) chargeUp(t, e, R, e.u);
    if (e.act.aura) aura(t, e, R, Math.min(1, 0.5 + e.u));
    if (e.act.thunder) {
      const age = t - e.act.t;
      if (age < 0.55) thunderEffect(t, e, R, e.act.target ?? 0, Math.min(1, 1 - age / 0.55 + 0.3));

      if (age < 0.16) whiteFlash(0.55 * (1 - age / 0.16));
    }

    if (struck && power === "eclair") strike(t, e, R, struck);
    else if (struck && power === "feu") ignite(t, e, R, struck);
    else if (struck && power === "espoir") irradiate(t, e, R, struck);
  }

  function drawSuffix(R: Landmarks, t: number): void {
    if (!SUFFIX) return;

    const end = WORD.length * LETTER_OFFSET + LETTER_FALL;
    const a = first ? Math.max(0, Math.min(1, (t - end) / 0.5)) : 1;
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.imageSmoothingEnabled = true;
    ctx.font = suffixFont((SUFFIX_HEIGHT / 0.5) * k);
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = tints.or;
    ctx.fillText(SUFFIX, (R.wordX + WORD_WIDTH + SUFFIX_GAP) * k, (R.wordY + LETTER_HEIGHT) * k);
    ctx.restore();
  }

  function frozen(): void {
    ctx.clearRect(0, 0, width, height);
    if (!character) return;
    const R = landmarks();
    WORD.forEach((c, n) => letter(c, R.wordX + n * (LETTER_WIDTH + LETTER_GAP), R.wordY));

    drawSuffix(R, 99);
    sprite(anim(["idle"]), R.underS, R.ground, 0);
  }

  function announceEnd(): void {
    if (endAnnounced || currentHold || !onDoneCb) return;
    endAnnounced = true;
    onDoneCb(currentName);
  }

  let counter = 0;
  // At rest, the last drawing and the planned wake-up; `animating`: the loop has started; `offscreen`: home not visible.
  let drawn = "";
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  let animating = false;
  let offscreen = false;

  // Scenario finished and effects off: only the sprite's frame changes, at its own rate (nothing to draw in between).
  function restFrame(t: number): { key: string; wait: number } | null {
    if (t < DURATION + 2 || leaving || currentLoop || first || pivot || !character) return null;
    // Letters burnt or gilded by a breath: their embers and their shaking follow time.
    if (characterPower() && ACTS.some((a) => a.breath || a.sweep)) return null;
    const e = state(t);
    if (CONTINUOUS_EFFECTS.some((c) => e.act[c])) return null;
    const name = anim(actAnim(e));
    const step = cadence(name);
    const elapsed = Math.max(0, t - e.act.t) * 1000;
    const { ink, or, dull } = tints;
    return {
      key: `${name}|${Math.floor(elapsed / step)}|${ink}|${or}|${dull}`,
      wait: step - (elapsed % step),
    };
  }

  function restart(): void {
    drawn = "";
    if (wakeTimer !== null) clearTimeout(wakeTimer);
    wakeTimer = null;
    if (loop === null && animating && !offscreen && alive) loop = requestAnimationFrame(image);
  }

  function stop(): void {
    if (loop !== null) cancelAnimationFrame(loop);
    if (wakeTimer !== null) clearTimeout(wakeTimer);
    loop = wakeTimer = null;
  }

  function image(nowSeconds: number): void {
    loop = requestAnimationFrame(image);
    if (paused) return;
    if (counter++ % 60 === 0) readTints();
    const t = nowSeconds / 1000 - startTime;
    if (t >= DURATION && leaving) {
      leaving = false;
      const n = after;
      after = null;
      if (n) playScenario(n);
      draw(0);
      return;
    }
    if (t >= DURATION) {
      first = false;
      announceEnd();

      if (currentLoop) {
        turn++;
        originX = null;
        startTime = nowSeconds / 1000;
        endAnnounced = false;
        draw(0);
        return;
      }
    }
    const calm = restFrame(t);
    if (!calm) {
      drawn = "";
      draw(t);
      return;
    }
    if (calm.key !== drawn) draw(t);
    drawn = calm.key;
    stop();
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      readTints();
      restart();
    }, calm.wait + 1);
  }

  function playScenario(name: string, opts: { intro?: boolean } = {}): void {
    if (!SCENARIOS[name]) return;

    if (leaving) {
      after = name;
      return;
    }
    const currentScenario = SCENARIOS[currentName];
    if (currentScenario && currentScenario.exit && name !== currentName && character && !plain.matches) {
      const t = paused ? tPause - startTime : performance.now() / 1000 - startTime;
      originX = state(Math.max(0, t)).x;
      setScenario(currentName, currentName, name);
      leaving = true;
      after = name;
      first = false;
      endAnnounced = true;
      startTime = performance.now() / 1000;
      return;
    }

    if (character && ACTS.length) {
      const t = paused ? tPause - startTime : performance.now() / 1000 - startTime;
      originX = state(Math.max(0, t)).x;
    }
    setScenario(name);
    first = opts.intro === true;
    startTime = performance.now() / 1000;
    tPause = startTime;

    if (plain.matches) {
      frozen();
      announceEnd();
    } else restart();
  }

  const onResize = () => {
    resize();
    if (plain.matches) frozen();
    else restart();
  };
  addEventListener("resize", onResize);

  resize();
  readTints();
  let alive = true;
  // Home out of view (hidden view, folded column): the loop stops, it resumes when it comes back.
  const observer =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(([entering]) => {
          offscreen = !entering?.isIntersecting;
          if (offscreen) stop();
          else restart();
        })
      : null;
  observer?.observe(host);
  const ready = loadCharacter(base, characterName, options.data)
    .then((p) => {
      if (!alive) return;
      character = p;
      mainCharacter = p;
      for (const nameA of p.linked || [])
        loadCharacter(base, nameA)
          .then((q) => {
            sceneCharacters.set(nameA, q);
            applyCharacter();
          })
          .catch((err: unknown) => log.warn(`[accueil] ${nameA} illisible : ${String(err)}`));
      applyCharacter();

      if (p.grow && p.grow !== 1) {
        characterScale = Math.min(1.6, characterScale * p.grow);
        GROUND_GAP = Math.round(NOMINAL_SIDE * characterScale) + 2;
        SCENE_HEIGHT = LETTER_HEIGHT + GROUND_GAP;
        resize();
      }

      setScenario(currentName);
      startTime = performance.now() / 1000;
      if (plain.matches) {
        frozen();
        announceEnd();
      } else {
        animating = true;
        restart();
      }
    })
    .catch((err: unknown) => {
      log.warn(`[accueil] mascotte ${characterName} illisible`, err);
      host.classList.add("accueil-erreur");
      host.setAttribute("data-erreur", `mascot "${characterName}" unreadable: ${String(err)}`);
    });

  return {
    choice: { character: characterName, typeface: typefaceKey, scenario: startName },

    get duration() {
      return DURATION;
    },

    get scenario() {
      return leaving ? after : currentName;
    },

    ready,
    play: playScenario,
    pause() {
      paused = true;
      tPause = performance.now() / 1000;
    },
    resume() {
      if (!paused) return;
      startTime += performance.now() / 1000 - tPause;
      paused = false;
      restart();
    },
    replay() {
      first = true;
      startTime = performance.now() / 1000;
      endAnnounced = false;
      restart();
    },

    seek(t, withIntro = true) {
      first = withIntro;
      paused = true;
      tPause = performance.now() / 1000;
      startTime = tPause - t;
      draw(t);
    },
    destroy() {
      alive = false;
      stop();
      observer?.disconnect();
      removeEventListener("resize", onResize);
      canvas.remove();
      caption?.remove();
    },
  };
}

// Effects of the current act that move as long as it lasts: the scene is not at rest.
const CONTINUOUS_EFFECTS = [
  "zzz",
  "burst",
  "breath",
  "sweep",
  "smoke",
  "charging",
  "aura",
  "thunder",
  "rear",
] as const;

const CADENCE: Record<string, number> = {
  eclair: 90,
  feu: 120,

  espoir: 150,
  idle: 200,
  wave: 130,
  jump: 110,
  review: 170,
  waiting: 190,
  running: 110,
  failed: 160,
  "run-left": 110,
  "run-right": 110,
  dance: 120,
  sleep: 320,
  cheer: 120,
  wake: 150,
  bounce: 120,
  look: 220,
  headbang: 65,
  vol: 110,
};
