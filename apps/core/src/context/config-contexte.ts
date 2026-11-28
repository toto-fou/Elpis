// SPDX-License-Identifier: MIT
/** apps/core/src/context/config-contexte.ts — textes et réglages injectés au LLM (`context_config.json`), chargés au démarrage : défaut = littéral de l'appelant. */
import { readFileSync } from "node:fs";

import { comparePointsDeCode, bestEffort, isErrno, warnThrottled } from "@elpis/common";
import {
  cheminContextConfig,
  config,
  errorLabelOf,
  parseContextConfig,
  readJsonFile,
  readTextNode,
  resolveRel,
  textNodeAt,
  toolEntryOf,
  toolsSwitchedOff,
  trimWhiteSpace,
  UNREADABLE,
} from "@elpis/config";
import type { ContextConfigFile, ErrorLabel, TextNode, TextPath } from "@elpis/config";

import { journal } from "../journal";
import { getCategories, manifestSource } from "../tools/categories";

const log = journal("context_config");
/** env `APP_CONTEXT_CONFIG` > `app.context_config_path` de config.json > défaut ; lu au chargement. */
export const CONTEXT_CONFIG_PATH = cheminContextConfig();

const DECODEUR = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `_load_system_prompt_file` : UTF-8 strict, BOM gardé, fins de ligne universelles ; `""` au moindre échec. */
function lirePrompt(chemin: string): string {
  if (!chemin.isWellFormed()) return "";
  try {
    return DECODEUR.decode(readFileSync(chemin)).replace(/\r\n?/g, "\n");
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[context] system prompt file read", e);
    return "";
  }
}

/** Text of a node: the text as written; a file read under the root, its inline text when the file is missing or blank; otherwise `defaut`. */
function nodeText(node: TextNode | null | undefined, defaut: string): string {
  if (!node) return defaut;
  if (node.kind === "text") return node.text;
  if (node.file !== null) {
    const text = lirePrompt(resolveRel(node.file, config.PROJECT_ROOT));
    if (trimWhiteSpace(text)) return text;
  }
  return node.inline !== null && trimWhiteSpace(node.inline) !== "" ? node.inline : defaut;
}

/** Texte d'un nœud : chaîne telle quelle, `{"file"}` lu sous la racine (repli `inline`), `{"inline"}`, sinon `defaut`. */
export function resolveText(node: unknown, defaut = ""): string {
  return nodeText(readTextNode(node), defaut);
}

/** The text of a node that overrides a literal: a blank or absent text keeps `fallback`. */
function overrideText(node: TextNode | null | undefined, fallback: string): string {
  if (!node) return fallback;
  const text = nodeText(node, fallback);
  return trimWhiteSpace(text) ? text : fallback;
}

/** Accès typés à `context_config.json`, résolution des textes, interrupteurs d'outils et gating par catégorie. */
export class ContextConfig {
  /** The file as the shared schema reads it, deep-frozen. */
  readonly view: ContextConfigFile;
  readonly tpc: number;

  constructor(raw: unknown) {
    const { file, fallbacks } = parseContextConfig(raw);
    this.view = file;
    this.tpc = file.budgets.tokens_per_char;
    for (const f of fallbacks) log.warn(`key ${f.path || "(file)"}: ${f.reason}`);
  }

  /** Résolution brute : `""` rendu tel quel (« omettre »). */
  text(chemin: TextPath, defaut = ""): string {
    return nodeText(textNodeAt(this.view, chemin), defaut);
  }

  /** Valeur vide ou absente → `fallback` (le littéral du code) ; seule une valeur non vide surcharge. */
  override(chemin: TextPath, fallback = ""): string {
    return overrideText(textNodeAt(this.view, chemin), fallback);
  }

  /** On unless the file switches the tool off: `enabled` absent is on; `false`, `0`, an off word, `null`, blank text or an unreadable value is off. */
  toolEnabled(name: string): boolean {
    return toolEntryOf(this.view, name)?.enabled ?? true;
  }

  /** Names whose switch reads as off: the tool host's switch set too. */
  disabledTools(): Set<string> {
    return toolsSwitchedOff(this.view);
  }

  toolDescription(name: string, fallback = ""): string {
    return overrideText(toolEntryOf(this.view, name)?.description, fallback);
  }

  /** Délai par outil en secondes ; 0 = pas de surcharge (le défaut global s'applique). */
  toolTimeoutS(name: string): number {
    return toolEntryOf(this.view, name)?.timeout_s ?? 0;
  }

  /** Message and fix that replace the wording of error `code`, or null. */
  errorLabel(code: string): ErrorLabel | null {
    return errorLabelOf(this.view, code);
  }

  gatingEnabled(): boolean {
    return this.view.tool_gating.enabled;
  }

  /** Vrai si une catégorie listée dans `tool_gating.gated` (`keyword:a,b`) n'a aucun de ses mots-clés dans le texte ; un gate illisible la garde masquée. */
  categoryGatedOut(category: string | null | undefined, keywordsText: string | null = ""): boolean {
    if (!category || !this.gatingEnabled()) return false;
    const gated = this.view.tool_gating.gated;
    if (gated === UNREADABLE) return true;
    const regle = Object.hasOwn(gated, category) ? gated[category] : undefined;
    if (regle === UNREADABLE) return true;
    if (regle === undefined || !regle.startsWith("keyword:")) return false;
    const mots = regle
      .slice("keyword:".length)
      .split(",")
      .map(trimWhiteSpace)
      .filter((k) => k !== "")
      .map((k) => k.toLowerCase());
    const bas = (keywordsText || "").toLowerCase();
    return !mots.some((k) => bas.includes(k));
  }

  /** Estimation en tokens : `s.length` (unités UTF-16) × `budgets.tokens_per_char` (sinon 1/`CHARS_PER_TOKEN`). */
  estTokens(s: string | null | undefined): number {
    return Math.trunc((s || "").length * this.tpc);
  }

  /** Budgets d'avertissement au chargement (`fail_on_overrun` lève), puis signal du gating inerte. */
  validate(): void {
    for (const [cheminTexte, budget] of [
      ["system_prompt", this.view.budgets.warn_system_total],
      ["compression.system_prompt", this.view.budgets.warn_compression_summary],
    ] as const) {
      if (budget <= 0) continue;
      const n = this.estTokens(this.text(cheminTexte));
      if (n <= budget) continue;
      const message = `${cheminTexte}: ~${n} tok > budget ${budget}`;
      if (this.view.budgets.fail_on_overrun) throw new Error(`[context_config] ${message}`);
      log.warn(message);
    }
    this.signalerGatingInerte();
  }

  /** `tool_gating.gated` n'a aucun effet (gating par mots-clés non câblé) : le dire une fois au chargement. */
  private signalerGatingInerte(): void {
    const gated = this.view.tool_gating.gated;
    const noms = gated === UNREADABLE ? [] : Object.keys(gated);
    if (!this.gatingEnabled() || noms.length === 0) return;
    log.warn(
      `tool_gating.gated liste ${noms.length} catégorie(s) (${[...noms].sort(comparePointsDeCode).join(", ")}) ` +
        "mais le gating par mots-clés n'est PAS câblé : aucune catégorie ne sera masquée. Réglage sans effet — " +
        "utilisez les toggles du panneau Outils, ou tools.<nom>.enabled=false pour retirer un outil.",
    );
    this.signalerCategoriesInconnues(noms);
  }

  /** Noms de `gated` absents du registre ; registre vide ou illisible : rien à dire. */
  private signalerCategoriesInconnues(noms: string[]): void {
    bestEffort("[context] tool gating categories check", () => {
      if (manifestSource() === "empty") return;
      const connues = new Set(getCategories(true).map((c) => c.name));
      const inconnues = [...new Set(noms)].filter((n) => !connues.has(n)).sort(comparePointsDeCode);
      if (inconnues.length > 0)
        log.warn(
          `tool_gating.gated : catégorie(s) inconnue(s) du registre : ${inconnues.join(", ")} ` +
            `(connues : ${[...connues].sort(comparePointsDeCode).join(", ")})`,
        );
    });
  }
}

/** `_load()` : `{}` si le fichier manque (replis partout) ; un échec de validation ne lève que sous `fail_on_overrun`. */
export function chargerContextConfig(chemin: string = CONTEXT_CONFIG_PATH): ContextConfig {
  const cfg = new ContextConfig(readJsonFile(chemin));
  try {
    cfg.validate();
  } catch (e) {
    if (cfg.view.budgets.fail_on_overrun) throw e;
    log.error({ err: e }, "validation soft-failed");
  }
  return cfg;
}

/** Singleton chargé au démarrage ; la liaison ESM suit `reload()`. */
export let CTX: ContextConfig = chargerContextConfig();

export function reload(): void {
  CTX = chargerContextConfig();
}
