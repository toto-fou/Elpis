// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/static-classes.test.ts — static guards on the CSS and pages: no Tailwind class composed at runtime, tone tables kept as literals, light neutrals following the dark theme (token bridge or remap), pages reduced to a shell. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";
import { readSheet } from "./sheet";

const FRONT = join(import.meta.dirname, "../..");
const SRC = join(FRONT, "src");
const CSS = join(FRONT, "css", "style.css");
const PAGES = ["index.html", "admin.html"] as const;
const NEUTRALS = ["slate", "gray", "zinc", "neutral", "stone"];
const COLOR_PREFIXES = [
  "bg",
  "text",
  "ring",
  "border",
  "from",
  "to",
  "via",
  "fill",
  "stroke",
  "shadow",
  "divide",
  "outline",
  "accent",
  "decoration",
  "placeholder",
];
const LITERAL_TABLES: readonly [string, string][] = [
  ["KV_TONES", "src/features/chat/models/models.ts"],
  ["COLORS", "src/utils/tool-categories.ts"],
  ["STATUS_DOTS", "src/features/settings/sandbox.ts"],
  ["EXPORT_ICONS", "src/features/chat/composer/slash-commands.ts"],
];
// Light shades only: beyond, the colour is already dark.
const LIGHT_SHADE_MAX = 300;
// Neutral opacity variants without dark remap: a named debt, frozen so no new one slips in silently.
const KNOWN_OPACITIES_WITHOUT_REMAP = new Set(["bg-slate-100/70", "bg-slate-100/80"]);
// Light `text-*` is excluded: light text sits on an intentionally dark background.
const CHECKED_FAMILIES = ["bg", "border", "ring"];
const ENTRIES: Record<(typeof PAGES)[number], [string, string, string]> = {
  "index.html": ["main", "App", "createRoot("],
  "admin.html": ["admin", "AppConsole", "createConsoleRoot("],
};

const read = (p: string): string => readFileSync(p, "utf8");

/** Strips // and block comments: a comment describing the trap must not trigger it. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/(?<![:'"`])\/\/[^\n'"`]*$/gm, "");
}

function sourceFiles(): string[] {
  return (readdirSync(SRC, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => /\.(ts|vue)$/.test(f))
    .sort()
    .map((f) => join(SRC, f))
    .filter((p) => statSync(p).isFile());
}

describe("no Tailwind class composed on the fly", () => {
  it("no concatenation or interpolation of class names", () => {
    const prefixs = COLOR_PREFIXES.join("|");
    const patterns = [
      new RegExp(`['"\`](?:${prefixs})-['"\`]\\s*\\+`),
      new RegExp(`[\`'"](?:${prefixs})-\\$\\{`),
      /\$\{[^}]+\}-(?:50|[1-9]00)(?![\w-])/,
      /\+\s*['"`]-(?:50|[1-9]00)['"`]/,
    ];
    const offenders: string[] = [];
    for (const f of sourceFiles()) {
      stripComments(read(f))
        .split("\n")
        .forEach((line, i) => {
          if (patterns.some((m) => m.test(line)))
            offenders.push(`${relative(FRONT, f)}:${i + 1} — ${line.trim().slice(0, 120)}`);
        });
    }
    expect(
      offenders,
      "the sheet is precompiled: write the class out in full (KV_TONES, COLORS, STATUS_DOTS)",
    ).toEqual([]);
  });

  it.each(LITERAL_TABLES)("%s is still declared in %s", (name, file) => {
    const src = read(join(FRONT, file));
    expect(src).toMatch(new RegExp(`\\b(?:const|var|let)\\s+${name}\\s*(?::[^=]+)?=`));
  });

  it("KV_TONES values are complete classes", () => {
    const src = read(join(SRC, "features", "chat", "models", "models.ts"));
    const start = src.indexOf("KV_TONES");
    const block = src.slice(start, src.indexOf("}", src.indexOf("{", start)) + 1);
    const classes = [...block.matchAll(/['"]([a-z-]+(?:-\d+)?(?:\/\d+)?)['"]/g)].map((m) => m[1] ?? "");
    const complete = classes.filter((c) => new RegExp(`^(?:${COLOR_PREFIXES.join("|")})-`).test(c));
    expect(complete.length, block).toBeGreaterThan(0);
    for (const c of complete) expect(c, "a fragment, not a complete class").toMatch(/-\d+(?:\/\d+)?$/);
  });
});

describe("dark mode remaps", () => {
  let covered: Set<string>;
  let sources: string;

  beforeAll(() => {
    const css = readSheet(CSS);
    covered = new Set<string>();
    for (const m of css.matchAll(/body\s+\.([A-Za-z0-9\\/_.:-]+)\s*\{([^}]*)\}/g)) {
      if ((m[2] ?? "").includes("var(--")) covered.add((m[1] ?? "").replaceAll("\\", ""));
    }
    for (const m of css.matchAll(/body\.elpis-dark-surface\s+\.([A-Za-z0-9\\/_.:-]+)/g))
      covered.add((m[1] ?? "").replaceAll("\\", ""));
    sources = [...sourceFiles(), ...PAGES.map((p) => join(FRONT, p))]
      .filter((f) => existsSync(f))
      .map(read)
      .join("\n");
  });

  function usedNeutrals(prefix: string): [string, number, boolean][] {
    const pattern = new RegExp(
      `(?<![\\w-])(?:[a-z-]+:)*(${prefix}-(?:${NEUTRALS.join("|")})-(\\d+)(/\\d+)?)(?![\\w-])`,
      "g",
    );
    const found = new Map<string, [string, number, boolean]>();
    for (const m of sources.matchAll(pattern)) {
      const entry: [string, number, boolean] = [m[1] ?? "", Number(m[2]), Boolean(m[3])];
      found.set(entry.join("|"), entry);
    }
    return [...found.values()];
  }

  it.each(CHECKED_FAMILIES)("%s: plain light neutrals follow the theme", (prefix) => {
    const missing = usedNeutrals(prefix)
      .filter(([c, shade, opacity]) => shade <= LIGHT_SHADE_MAX && !opacity && !covered.has(c))
      .map(([c]) => c)
      .sort();
    expect(missing, "add the class to the token bridge or a body.elpis-dark-surface rule").toEqual([]);
  });

  it.each(CHECKED_FAMILIES)("%s: no new neutral opacity variant without remap", (prefix) => {
    const added = usedNeutrals(prefix)
      .filter(
        ([c, shade, opacity]) =>
          shade <= LIGHT_SHADE_MAX && opacity && !covered.has(c) && !KNOWN_OPACITIES_WITHOUT_REMAP.has(c),
      )
      .map(([c]) => c)
      .sort();
    expect(added).toEqual([]);
  });

  it("the tolerated opacities list holds no dead class", () => {
    const used = new Set(CHECKED_FAMILIES.flatMap((p) => usedNeutrals(p).map(([c]) => c)));
    const obsolete = [...KNOWN_OPACITIES_WITHOUT_REMAP].filter((c) => covered.has(c) || !used.has(c)).sort();
    expect(obsolete).toEqual([]);
  });

  it("the dark surface marker set by the settings is the one the remaps use", () => {
    expect(read(join(SRC, "features", "settings", "skin.ts"))).toContain("elpis-dark-surface");
    expect(readSheet(CSS)).toContain("elpis-dark-surface");
  });
});

describe.each(PAGES)("page %s", (page) => {
  const html = (): string => read(join(FRONT, page));

  it("no script, no style, no style= or on…= attribute, no @include", () => {
    expect(html()).not.toMatch(/<script\b/i);
    expect(html()).not.toMatch(/<style\b/i);
    expect(html()).not.toMatch(/\sstyle\s*=/i);
    expect(html()).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html()).not.toContain("@include");
  });

  it("the diagnostic precedes the application", () => {
    const [entry] = ENTRIES[page];
    const diag = html().indexOf("<!-- @entree diagnostic -->");
    const app = html().indexOf(`<!-- @entree ${entry} -->`);
    expect(diag).toBeGreaterThanOrEqual(0);
    expect(diag).toBeLessThan(app);
    expect(html()).toContain('id="app"');
    expect(html()).toContain("v-cloak");
  });

  it("the entry mounts a precompiled root that creates its page root, once the interface language is loaded", () => {
    const [entry, root, create] = ENTRIES[page];
    const src = read(join(SRC, "entries", `${entry}.ts`));
    expect(src).toContain(`import ${root} from "../components/root/${root}.vue";`);
    expect(src).toContain(`const app = createApp(${root});`);
    expect(src.indexOf("await startI18n(")).toBeGreaterThan(-1);
    expect(src.indexOf("await startI18n(")).toBeLessThan(src.indexOf('app.mount("#app")'));
    expect(read(join(SRC, "components", "root", `${root}.vue`))).toContain(create);
    expect(existsSync(join(FRONT, "js")), "apps/frontend/js/ is back").toBe(false);
    expect(existsSync(join(FRONT, "includes")), "apps/frontend/includes/ is back").toBe(false);
  });
});
