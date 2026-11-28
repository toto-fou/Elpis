// SPDX-License-Identifier: MIT
/** apps/core/test/context/config-contexte.test.ts — `context_config.json` sur plusieurs fichiers de test, chemin, journal et singleton (vecteurs Python). */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { comparePointsDeCode } from "@elpis/common";
import { CHARS_PER_TOKEN, config, isTextPath, readJsonFile } from "@elpis/config";

import {
  chargerContextConfig,
  ContextConfig,
  CTX,
  reload,
  resolveText,
} from "../../src/context/config-contexte";
import { ingestTools, reinitialiserRegistre } from "../../src/tools/categories";
import { lireVecteurs, rejouer } from "../vecteurs-moteur";
import type { Attendu } from "../vecteurs-moteur";

type Paire<T> = [T, Attendu];

interface Config {
  nom: string;
  texte: string | null;
  registre: string[];
  tpc: unknown;
  get: Paire<string>[];
  text: Paire<string>[];
  override: Paire<string>[];
  tool_enabled: Paire<string>[];
  disabled_tools: Attendu;
  tool_description: Paire<string>[];
  budget_raw: Paire<string>[];
  tool_timeout_s: Paire<string>[];
  gating_enabled: Attendu;
  category_gated_out: [string | null, string | null, Attendu][];
  est_tokens: Paire<string | null>[];
  validate: Attendu;
  validate_journal: [string, string][];
  load: { ok: true } | { erreur: string; message: string };
  load_journal: [string, string][];
}

interface Vecteurs {
  fichiers: Record<string, { texte: string } | { hex: string }>;
  noeuds: ({ noeud: unknown; defaut: string } & Attendu)[];
  configs: Config[];
  chemins: { env: string | null; chemin: string }[];
}

const v = lireVecteurs<Vecteurs>("contexte-config");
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

function attendu(a: Attendu): Attendu {
  return "valeur" in a ? { valeur: local(a.valeur) } : a;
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
  reinitialiserRegistre({ cheminCache: fichier });
  if (categories.length > 0)
    ingestTools(categories.map((c) => ({ name: `outil_${c}`, _meta: { category: c } })));
}

const ASTRAL = /[\u{10000}-\u{10ffff}]/u;

const NON_FINITE_RATIO = new Set(["nan_json", "tpc_nan_budget", "tpc_infini_leve"]);

/** The node a dotted path names in a decoded file (the replay of the recorded text forms). */
function nodeAt(raw: unknown, p: string): unknown {
  let node = raw;
  for (const key of p.split(".")) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

const WHY_NODE = "a text node whose inline text is not text no longer reads in its Python spelling";
const WHY_TPC =
  "a non-finite tokens_per_char is refused: the default ratio applies, so the estimates and the overrun check no longer fail";
const WHY_SWITCH =
  "one switch set for the core and the tool host: an off word, null, blank or an unreadable value or entry is off";
const WHY_TIMEOUT = "an infinite timeout is refused: no override";
const WHY_GATED = "an unreadable gating map or rule keeps its categories gated instead of raising";
const WHY_TOOLS = "a tools section that is not an object reads as no tool";
/** Recorded rows whose outcome the typed reader changes, by `config › row`: the new outcome and why. */
const CHANGED: Record<string, { now: Attendu; why: string }> = {
  'node › {"inline":5} def': { now: { valeur: "def" }, why: WHY_NODE },
  'node › {"inline":5} ': { now: { valeur: "" }, why: WHY_NODE },
  "nan_json › tpc": { now: { valeur: 0.30303030303030304 }, why: WHY_TPC },
  "complet › text context.inline_nombre": { now: { valeur: "DEF" }, why: WHY_NODE },
  "complet › tool_enabled texte": { now: { valeur: false }, why: WHY_SWITCH },
  "complet › tool_enabled vrai_texte": { now: { valeur: false }, why: WHY_SWITCH },
  "complet › disabled_tools": {
    now: { valeur: ["a.b", "execute_shell", "faux0", "nul", "texte", "vrai_texte"] },
    why: WHY_SWITCH,
  },
  "complet › tool_timeout_s inf": { now: { valeur: 0 }, why: WHY_TIMEOUT },
  "complet › category_gated_out nombre 5": { now: { valeur: true }, why: WHY_GATED },
  "complet › journal": {
    now: {
      valeur: [
        [
          "WARNING",
          "[context_config] tool_gating.gated liste 6 catégorie(s) (accent, autre, browser, git, nombre, vide) mais le gating par mots-clés n'est PAS câblé : aucune catégorie ne sera masquée. Réglage sans effet — utilisez les toggles du panneau Outils, ou tools.<nom>.enabled=false pour retirer un outil.",
        ],
      ],
    },
    why: WHY_GATED,
  },
  "complet › journal du chargement": {
    now: {
      valeur: [
        [
          "WARNING",
          "[context_config] tool_gating.gated liste 6 catégorie(s) (accent, autre, browser, git, nombre, vide) mais le gating par mots-clés n'est PAS câblé : aucune catégorie ne sera masquée. Réglage sans effet — utilisez les toggles du panneau Outils, ou tools.<nom>.enabled=false pour retirer un outil.",
        ],
      ],
    },
    why: WHY_GATED,
  },
  "tpc_nan_budget › tpc": { now: { valeur: 0.30303030303030304 }, why: WHY_TPC },
  "tpc_nan_budget › validate": { now: { valeur: null }, why: WHY_TPC },
  "tpc_nan_budget › journal du chargement": { now: { valeur: [] }, why: WHY_TPC },
  "tpc_infini_leve › tpc": { now: { valeur: 0.30303030303030304 }, why: WHY_TPC },
  "tpc_infini_leve › validate": { now: { valeur: null }, why: WHY_TPC },
  "tpc_infini_leve › chargement": { now: { valeur: { ok: true } }, why: WHY_TPC },
  "gating_liste › category_gated_out git bonjour": { now: { valeur: true }, why: WHY_GATED },
  "gating_liste › category_gated_out git please COMMIT": { now: { valeur: true }, why: WHY_GATED },
  "gating_liste › journal": { now: { valeur: [] }, why: WHY_GATED },
  "gating_liste › journal du chargement": { now: { valeur: [] }, why: WHY_GATED },
  "gating_nombre › category_gated_out git bonjour": { now: { valeur: true }, why: WHY_GATED },
  "gating_nombre › category_gated_out git please COMMIT": { now: { valeur: true }, why: WHY_GATED },
  "gating_texte › category_gated_out git bonjour": { now: { valeur: true }, why: WHY_GATED },
  "gating_texte › category_gated_out git please COMMIT": { now: { valeur: true }, why: WHY_GATED },
  "gating_texte › journal": { now: { valeur: [] }, why: WHY_GATED },
  "gating_texte › journal du chargement": { now: { valeur: [] }, why: WHY_GATED },
  "tools_liste › disabled_tools": { now: { valeur: [] }, why: WHY_TOOLS },
  "complet (registre peuplé) › journal": {
    now: {
      valeur: [
        [
          "WARNING",
          "[context_config] tool_gating.gated liste 6 catégorie(s) (accent, autre, browser, git, nombre, vide) mais le gating par mots-clés n'est PAS câblé : aucune catégorie ne sera masquée. Réglage sans effet — utilisez les toggles du panneau Outils, ou tools.<nom>.enabled=false pour retirer un outil.",
        ],
        [
          "WARNING",
          "[context_config] tool_gating.gated : catégorie(s) inconnue(s) du registre : accent, autre, browser, nombre, vide (connues : fs, git, task)",
        ],
      ],
    },
    why: WHY_GATED,
  },
  "complet (registre peuplé) › journal du chargement": {
    now: {
      valeur: [
        [
          "WARNING",
          "[context_config] tool_gating.gated liste 6 catégorie(s) (accent, autre, browser, git, nombre, vide) mais le gating par mots-clés n'est PAS câblé : aucune catégorie ne sera masquée. Réglage sans effet — utilisez les toggles du panneau Outils, ou tools.<nom>.enabled=false pour retirer un outil.",
        ],
        [
          "WARNING",
          "[context_config] tool_gating.gated : catégorie(s) inconnue(s) du registre : accent, autre, browser, nombre, vide (connues : fs, git, task)",
        ],
      ],
    },
    why: WHY_GATED,
  },
  "gating_liste (registre peuplé) › category_gated_out git bonjour": {
    now: { valeur: true },
    why: WHY_GATED,
  },
  "gating_liste (registre peuplé) › category_gated_out git please COMMIT": {
    now: { valeur: true },
    why: WHY_GATED,
  },
  "gating_liste (registre peuplé) › journal": { now: { valeur: [] }, why: WHY_GATED },
  "gating_liste (registre peuplé) › journal du chargement": { now: { valeur: [] }, why: WHY_GATED },
};

/** A recorded row, or its new outcome when the reader changed it. */
function row(config: string, label: string, f: () => unknown, recorded: Attendu): void {
  const change = CHANGED[`${config} › ${label}`];
  rejouer(f, attendu(change ? change.now : recorded), `${config} › ${label}`);
}

/** The key-by-key fallback traces are not part of the recorded journals (the characterization pins them). */
const recordedLines = (lines: [string, string][]): [string, string][] =>
  lines.filter(([, m]) => !m.startsWith("[context_config] key "));

describe("vecteurs Python de llm_core/context_config.py", () => {
  it("est_tokens counts UTF-16 units: an emoji costs two", () => {
    expect(new ContextConfig({ budgets: { tokens_per_char: 0.5 } }).estTokens("😀😀")).toBe(2);
  });

  it("résolution d'un nœud de texte", () => {
    for (const n of v.noeuds)
      row("node", `${JSON.stringify(n.noeud)} ${n.defaut}`, () => resolveText(local(n.noeud), n.defaut), n);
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
      // Retired: `get` of an arbitrary path (no caller; the error labels are read by `errorLabel`).
      const raw: unknown = c.texte === null ? {} : readJsonFile(chemin);
      for (const [p, a] of c.text)
        row(
          c.nom,
          `text ${p}`,
          () => (isTextPath(p) ? cfg.text(p, "DEF") : resolveText(nodeAt(raw, p), "DEF")),
          a,
        );
      // Retired: `override` of a path no caller reads (the node forms are replayed by `text` above).
      for (const [p, a] of c.override.filter(([p]) => isTextPath(p)))
        row(label, `override ${p}`, () => (isTextPath(p) ? cfg.override(p, "FALLBACK") : null), a);
      for (const [n, a] of c.tool_enabled) row(label, `tool_enabled ${n}`, () => cfg.toolEnabled(n), a);
      row(
        c.nom,
        "disabled_tools",
        () => [...cfg.disabledTools()].sort(comparePointsDeCode),
        c.disabled_tools,
      );
      for (const [n, a] of c.tool_description)
        row(label, `tool_description ${n}`, () => cfg.toolDescription(n, "DOC"), a);
      // Retired: the raw `budgets` accessor (the typed window budget is replayed by budget.test.ts).
      for (const [n, a] of c.tool_timeout_s) row(label, `tool_timeout_s ${n}`, () => cfg.toolTimeoutS(n), a);
      row(label, "gating_enabled", () => cfg.gatingEnabled(), c.gating_enabled);
      for (const [cat, texte, a] of c.category_gated_out)
        row(label, `category_gated_out ${cat} ${texte}`, () => cfg.categoryGatedOut(cat, texte), a);
      // Retired: the recorded estimate of astral text counts code points; est_tokens counts UTF-16 units now.
      // Retired: the estimates of a non-finite ratio (they pinned the error it raised; the default ratio applies now).
      if (!NON_FINITE_RATIO.has(c.nom))
        for (const [t, a] of c.est_tokens.filter(([t]) => t === null || !ASTRAL.test(t)))
          row(label, `est_tokens ${t}`, () => cfg.estTokens(t), a);
      const valider = (): null => {
        cfg.validate();
        return null;
      };
      // Retired: the Python type of the overrun failure; it is the module's own Error, and its message is asserted.
      const overrun = "erreur" in c.load && c.load.erreur === "ValueError" ? c.load.message : null;
      const validated = journal(() => {
        if (overrun === null) row(label, "validate", valider, c.validate);
        else expect(valider, `${label} › validate`).toThrow(overrun);
      });
      row(label, "journal", () => recordedLines(validated), { valeur: c.validate_journal });
      let charge: unknown = null;
      const loaded = journal(() => {
        try {
          chargerContextConfig(chemin);
          charge = { ok: true };
        } catch (e) {
          charge = { message: (e as Error).message };
        }
      });
      row(label, "journal du chargement", () => recordedLines(loaded), { valeur: c.load_journal });
      row(label, "chargement", () => charge, { valeur: overrun === null ? c.load : { message: overrun } });
    });
  }

  it("CONTEXT_CONFIG_PATH : APP_CONTEXT_CONFIG lue au chargement, relative à la racine, normalisée comme Path", async () => {
    for (const c of v.chemins) {
      vi.resetModules();
      vi.stubEnv("APP_CONTEXT_CONFIG", c.env === null ? undefined : c.env.replaceAll("<TMP>", TMP));
      const module = await import("../../src/context/config-contexte");
      // Écart voulu : le fichier par défaut a quitté shared_infra/ pour packages/config/.
      const chemin = c.env?.trim() ? c.chemin : "<RACINE>/packages/config/context_config.json";
      const attendu = chemin.replace("<TMP>", TMP).replace("<RACINE>", config.PROJECT_ROOT);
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
