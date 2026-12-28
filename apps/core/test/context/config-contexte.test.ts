// SPDX-License-Identifier: MIT
/** apps/core/test/context/config-contexte.test.ts — `context_config.json` sur plusieurs fichiers de test, chemin, journal et singleton (vecteurs enregistrés). */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHARS_PER_TOKEN, config, readJsonFile } from "@elpis/config";
import type { TextPath } from "@elpis/config";

import {
  chargerContextConfig,
  ContextConfig,
  CTX,
  reload,
  resolveText,
} from "../../src/context/config-contexte";
import { ingestTools, resetRegistry } from "../../src/tools/categories";
/** What a call gives: its value, or the name and message of the error it throws. */
type Attendu = { valeur: unknown } | { erreur: string; message: string };
type Paire<T> = [T, Attendu];

interface Config {
  nom: string;
  texte: string | null;
  registre: string[];
  tpc: number;
  text: Paire<string>[];
  override: Paire<string>[];
  tool_enabled: Paire<string>[];
  disabled_tools: Attendu;
  tool_description: Paire<string>[];
  tool_timeout_s: Paire<string>[];
  gating_enabled: Attendu;
  category_gated_out: [string | null, string | null, Attendu][];
  est_tokens: Paire<string | null>[];
  validate: Attendu;
  validate_journal: [string, string][];
  load: Attendu;
  load_journal: [string, string][];
}

interface Vecteurs {
  fichiers: Record<string, { texte: string } | { hex: string }>;
  noeuds: ({ noeud: unknown; defaut: string } & Attendu)[];
  configs: Config[];
  chemins: { env: string | null; chemin: string }[];
}

const v = JSON.parse(
  readFileSync(new URL("../vecteurs/contexte-config.json", import.meta.url), "utf-8"),
) as Vecteurs;
const TMP = path.join(DOSSIER_MOTEUR, "contexte");
mkdirSync(TMP, { recursive: true });
for (const [nom, contenu] of Object.entries(v.fichiers))
  writeFileSync(path.join(TMP, nom), "hex" in contenu ? Buffer.from(contenu.hex, "hex") : contenu.texte);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** `<TMP>` des vecteurs → dossier de ce test, partout dans une valeur. */
function local(x: unknown): unknown {
  if (typeof x === "string") return x.replaceAll("<TMP>", TMP);
  if (Array.isArray(x)) return x.map(local);
  if (typeof x === "object" && x !== null)
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, local(y)]));
  return x;
}

/** The value `f` returns, or the name and message of the error it throws, in the recorded form. */
function outcome(f: () => unknown): Attendu {
  try {
    return { valeur: f() };
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return { erreur: e.name, message: e.message };
  }
}

/** Lignes `[niveau, message]` du domaine `context_config` écrites sur stderr pendant `f` (avertissement et au-delà). */
function journal(f: () => void): [string, string][] {
  const lignes: string[] = [];
  const espion = vi.spyOn(process.stderr, "write").mockImplementation(((texte: unknown) => {
    lignes.push(String(texte));
    return true;
  }) as typeof process.stderr.write);
  try {
    f();
  } finally {
    espion.mockRestore();
  }
  return lignes
    .map((l) => l.split("\n")[0] ?? "")
    .map((l) => l.split(" "))
    .filter((m) => ["WARNING", "ERROR", "CRITICAL"].includes(m[1] ?? "") && m[2] === "[context_config]")
    .map((m) => [m[1] ?? "", m.slice(2).join(" ")]);
}

function preparerRegistre(categories: string[], nom: string): void {
  const fichier = path.join(DOSSIER_MOTEUR, "registres", `${nom}-${categories.length}`, "cache.json");
  rmSync(fichier, { force: true });
  resetRegistry({ cachePath: fichier });
  if (categories.length > 0)
    ingestTools(categories.map((c) => ({ name: `outil_${c}`, _meta: { category: c } })));
}

/** The text paths the application reads; the other recorded ones are read from the decoded file. */
const TEXT_PATHS: ReadonlySet<string> = new Set<TextPath>([
  "system_prompt",
  "compression.system_prompt",
  "compression.reinjection_note",
  "context.sandbox_prefix",
  "context.compact_retry",
  "vision.image_caption",
  "result_formatting.fallback_wrapper",
  "memory.header_template",
  "skills.header",
  "assembly.separator",
]);

/** The node a dotted path names in a decoded file (the replay of the recorded text forms). */
function nodeAt(raw: unknown, p: string): unknown {
  let node = raw;
  for (const key of p.split(".")) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** A recorded row compared with what the code gives now; `<TMP>` stands for this test's folder. */
function row(config: string, label: string, f: () => unknown, recorded: Attendu): void {
  expect(outcome(f), `${config} › ${label}`).toEqual(local(recorded));
}

/** The key-by-key fallback traces are not part of the recorded journals (the characterization pins them). */
const recordedLines = (lines: [string, string][]): [string, string][] =>
  lines.filter(([, m]) => !m.startsWith("[context_config] key "));

describe("vecteurs enregistrés de context_config", () => {
  it("est_tokens counts UTF-16 units: an emoji costs two", () => {
    expect(new ContextConfig({ budgets: { tokens_per_char: 0.5 } }).estTokens("😀😀")).toBe(2);
  });

  it("résolution d'un nœud de texte", () => {
    for (const { noeud, defaut, ...recorded } of v.noeuds)
      row("node", `${JSON.stringify(noeud)} ${defaut}`, () => resolveText(local(noeud), defaut), recorded);
  });

  for (const c of v.configs) {
    it(`configuration ${c.nom}${c.registre.length > 0 ? " (registre peuplé)" : ""}`, () => {
      preparerRegistre(c.registre, c.nom);
      const chemin = path.join(TMP, `${c.nom}.json`);
      rmSync(chemin, { force: true });
      if (c.texte !== null) writeFileSync(chemin, c.texte.replaceAll("<TMP>", TMP));
      const cfg = new ContextConfig(readJsonFile(chemin));
      const label = `${c.nom}${c.registre.length > 0 ? " (registre peuplé)" : ""}`;
      row(label, "tpc", () => cfg.tpc, { valeur: c.tpc });
      const raw: unknown = c.texte === null ? {} : readJsonFile(chemin);
      for (const [p, a] of c.text)
        row(
          c.nom,
          `text ${p}`,
          () => (TEXT_PATHS.has(p) ? cfg.text(p as TextPath, "DEF") : resolveText(nodeAt(raw, p), "DEF")),
          a,
        );
      for (const [p, a] of c.override)
        row(label, `override ${p}`, () => cfg.override(p as TextPath, "FALLBACK"), a);
      for (const [n, a] of c.tool_enabled) row(label, `tool_enabled ${n}`, () => cfg.toolEnabled(n), a);
      row(c.nom, "disabled_tools", () => [...cfg.disabledTools()].sort(), c.disabled_tools);
      for (const [n, a] of c.tool_description)
        row(label, `tool_description ${n}`, () => cfg.toolDescription(n, "DOC"), a);
      for (const [n, a] of c.tool_timeout_s) row(label, `tool_timeout_s ${n}`, () => cfg.toolTimeoutS(n), a);
      row(label, "gating_enabled", () => cfg.gatingEnabled(), c.gating_enabled);
      for (const [cat, texte, a] of c.category_gated_out)
        row(label, `category_gated_out ${cat} ${texte}`, () => cfg.categoryGatedOut(cat, texte), a);
      for (const [t, a] of c.est_tokens) row(label, `est_tokens ${t}`, () => cfg.estTokens(t), a);
      const valider = (): null => {
        cfg.validate();
        return null;
      };
      const validated = journal(() => row(label, "validate", valider, c.validate));
      row(label, "journal", () => recordedLines(validated), { valeur: c.validate_journal });
      const loaded = journal(() =>
        row(
          label,
          "chargement",
          () => {
            chargerContextConfig(chemin);
            return null;
          },
          c.load,
        ),
      );
      row(label, "journal du chargement", () => recordedLines(loaded), { valeur: c.load_journal });
    });
  }

  it("CONTEXT_CONFIG_PATH : APP_CONTEXT_CONFIG lue au chargement, relative à la racine, normalisée", async () => {
    for (const c of v.chemins) {
      vi.resetModules();
      vi.stubEnv("APP_CONTEXT_CONFIG", c.env === null ? undefined : c.env.replaceAll("<TMP>", TMP));
      const module = await import("../../src/context/config-contexte");
      const attendu = c.chemin.replace("<TMP>", TMP).replace("<RACINE>", config.PROJECT_ROOT);
      expect(module.CONTEXT_CONFIG_PATH, String(c.env)).toBe(attendu);
    }
  });
});

describe("comportements des tests pytest", () => {
  it("le JSON livré se charge, gating actif, mise en garde du gating inerte présente", () => {
    expect(CTX.gatingEnabled()).toBe(true);
    const livre = JSON.parse(
      readFileSync(path.join(config.PROJECT_ROOT, "packages", "config", "context_config.json"), "utf-8"),
    );
    expect(Object.keys(livre.tool_gating)).toContain("_WARNING_NOT_WIRED");
    expect(Object.keys(livre.tool_gating.gated ?? {})).not.toContain("firefox");
  });

  it("ratio de repli unifié (1/3.3) et surcharge budgets.tokens_per_char", () => {
    expect(new ContextConfig({}).tpc).toBeCloseTo(1 / CHARS_PER_TOKEN, 12);
    expect(new ContextConfig({ budgets: { tokens_per_char: 0.5 } }).tpc).toBe(0.5);
    expect(new ContextConfig({ budgets: { tokens_per_char: 0.25 } }).estTokens("x".repeat(400))).toBe(100);
    expect(new ContextConfig({}).estTokens("x".repeat(100))).toBe(30);
  });

  it("gating par mots-clés : liste blanche des catégories gérées, casse ignorée", () => {
    const cfg = new ContextConfig({
      tool_gating: {
        enabled: true,
        gated: { git: "keyword:git,commit,branch", browser: "keyword:screenshot" },
      },
    });
    expect(cfg.categoryGatedOut("git", "bonjour")).toBe(true);
    expect(cfg.categoryGatedOut("git", "please commit this")).toBe(false);
    expect(cfg.categoryGatedOut("browser", "take a SCREENSHOT")).toBe(false);
    expect(cfg.categoryGatedOut("fs", "bonjour")).toBe(false);
    expect(new ContextConfig({}).categoryGatedOut("git", "x")).toBe(false);
  });

  it("reload() recharge le singleton et la liaison importée le suit", () => {
    const avant = CTX;
    reload();
    expect(CTX).not.toBe(avant);
    expect(CTX.gatingEnabled()).toBe(avant.gatingEnabled());
  });
});
