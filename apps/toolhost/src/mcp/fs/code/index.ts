// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/code/index.ts — code_intel.py : langage d'après l'extension, plans, symboles, définitions, références et résumé (Python par un analyseur TS, autres langages par les replis sans tree-sitter). */
import type { Dict } from "@elpis/common";
import { safeSlice } from "@elpis/common";
import { isMap, isScalar, isSeq } from "yaml";
import type { YAMLMap } from "yaml";

import { compilePattern, escapeLiteral, matcher } from "../pattern";
import { textLines } from "../lines";
import { parseYamlDocuments, yamlValue } from "../yaml-read";
import {
  localiserCle,
  localiserNom,
  outlineBash,
  outlineJs,
  outlineJson,
  outlineMarkdown,
  outlineRobot,
  sansChainesNiCommentaires,
} from "./autres";
import { pythonOutline, pythonReferences } from "./python";

const EXTENSIONS: Readonly<Record<string, string>> = {
  ".py": "python",
  ".pyw": "python",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".robot": "robot",
  ".resource": "robot",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".json": "json",
  ".md": "markdown",
  ".markdown": "markdown",
};

/** Extensions parcourues par les recherches de symboles (`definition`, `references`). */
export const EXTENSIONS_CODE: readonly string[] = Object.keys(EXTENSIONS);

/** `PurePosixPath(p).suffix` (Python 3.13). */
export function suffixe(p: string): string {
  const nom = p.split("/").pop() ?? "";
  const i = nom.lastIndexOf(".");
  return i > 0 && i < nom.length - 1 ? nom.slice(i) : "";
}

/** `detect_language` : clé du langage d'après l'extension, `unknown` sinon. */
export function detecterLangage(p: string): string {
  return EXTENSIONS[suffixe(p).toLowerCase()] ?? "unknown";
}

const META_ANSIBLE = new Set(["name", "when", "with_items", "loop", "tags", "register", "become", "become_user", "delegate_to", "run_once", "ignore_errors", "vars", "notify", "changed_when", "failed_when", "no_log", "block", "rescue", "always"]); // prettier-ignore

function moduleAnsible(t: Map<unknown, unknown>): unknown {
  for (const [k] of t) if (typeof k !== "string" || !META_ANSIBLE.has(k)) return k;
  return null;
}

/** Name of a YAML key as the outline shows it. */
function strYaml(v: unknown): string {
  if (
    typeof v === "string" ||
    typeof v === "number" ||
    typeof v === "bigint" ||
    typeof v === "boolean" ||
    v === null
  )
    return String(v);
  throw new TypeError("unsupported YAML key");
}

/** A YAML document refused: message and line (1…) of the problem, shown as an `error` element of the outline. */
class YamlRefuse extends Error {
  readonly ligne: number;
  constructor(message: string, ligne: number) {
    super(message);
    this.ligne = ligne;
  }
}

/** Value of each YAML document; the first error or warning (unresolved tag) is a refusal. */
function documentsYaml(texte: string): unknown[] {
  const docs = parseYamlDocuments(texte);
  for (const d of docs) {
    const e = d.errors[0] ?? d.warnings[0];
    if (e !== undefined) {
      const premiere = (e.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/u, "");
      throw new YamlRefuse(premiere, e.linePos?.[0].line ?? 1);
    }
  }
  return docs.map((d) => {
    try {
      if (isSeq(d.contents)) for (const item of d.contents.items) if (isMap(item)) markNames(item);
      return yamlValue(d);
    } catch (e) {
      if (e instanceof Error) throw new YamlRefuse(e.message, 1);
      throw e;
    }
  });
}

/** A number or boolean scalar of a name position, kept with its text as written in the file (the value alone would print `2.0` as `2`). */
class SourceScalar {
  readonly source: string;
  readonly value: unknown;

  constructor(source: string, value: unknown) {
    this.source = source;
    this.value = value;
  }

  toJSON(): SourceScalar {
    return this;
  }
}

function markScalar(node: unknown): void {
  if (!isScalar(node) || typeof node.source !== "string") return;
  if (typeof node.value === "number" || typeof node.value === "bigint" || typeof node.value === "boolean")
    node.value = new SourceScalar(node.source, node.value);
}

const TASK_SECTIONS = ["pre_tasks", "tasks", "post_tasks", "handlers"];

/** Marks the scalars the outline prints as names (`name:` values and non-text keys such as a module) of a play or task map, and of the tasks under a play. */
function markNames(map: YAMLMap): void {
  const sections: unknown[] = [];
  for (const pair of map.items) {
    const key = isScalar(pair.key) ? pair.key : null;
    if (key === null) continue;
    if (key.value === "name") markScalar(pair.value);
    else if (typeof key.value !== "string") markScalar(key);
    else if (TASK_SECTIONS.includes(key.value)) sections.push(pair.value);
  }
  for (const section of sections)
    if (isSeq(section)) for (const item of section.items) if (isMap(item)) markNames(item);
}

/** Name of a YAML task or play as the outline shows it: a scalar as its text as written in the file. */
function yamlNameText(v: unknown): string {
  if (v instanceof SourceScalar) return v.source;
  if (typeof v === "string") return v;
  if (typeof v === "bigint" || typeof v === "number" || typeof v === "boolean") return String(v);
  throw new TypeError("unsupported YAML name");
}

/** A name value that is not printed as a name (empty or zero) without its marker. */
function unmarked(v: unknown): unknown {
  return v instanceof SourceScalar ? v.source : v;
}

function vrai(v: unknown): boolean {
  if (v instanceof SourceScalar) return vrai(v.value);
  if (v === null || v === undefined || v === false || v === "" || v === 0n || v === 0) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Map) return v.size > 0;
  return true;
}

function tachesYaml(texte: string, liste: unknown[], curseur: number, kind: string): [Dict[], number] {
  const sortie: Dict[] = [];
  for (const t of liste) {
    if (!(t instanceof Map)) continue;
    const nomVal = vrai(t.get("name")) ? t.get("name") : "";
    const mod = vrai(moduleAnsible(t)) ? moduleAnsible(t) : "";
    const tn = vrai(nomVal) ? yamlNameText(nomVal) : vrai(mod) ? yamlNameText(mod) : "<unnamed>";
    let l: number;
    if (vrai(nomVal)) l = localiserNom(texte, yamlNameText(nomVal), curseur);
    else if (vrai(mod)) l = localiserCle(texte, yamlNameText(mod), curseur);
    else l = curseur;
    curseur = l + 1;
    sortie.push({ kind, name: tn, line: l });
  }
  return [sortie, curseur];
}

/** `_outline_yaml` : plays et tâches Ansible, ou clés de premier niveau ; erreur de PyYAML en élément `error`. */
export function outlineYaml(texte: string): Dict[] {
  let docs: unknown[];
  try {
    docs = documentsYaml(texte);
  } catch (e) {
    if (e instanceof YamlRefuse)
      return [{ kind: "error", name: "yaml_error", line: e.ligne, message: e.message }];
    throw e;
  }
  const items: Dict[] = [];
  for (const doc of docs) {
    if (doc === null) continue;
    if (Array.isArray(doc)) {
      let curseur = 1;
      doc.forEach((item, pi) => {
        if (!(item instanceof Map)) return;
        if (item.has("hosts")) {
          const ligne = vrai(item.get("name"))
            ? localiserNom(texte, yamlNameText(item.get("name") || ""), curseur)
            : localiserCle(texte, "hosts", curseur);
          curseur = ligne + 1;
          const play: Dict = {
            kind: "play",
            name: item.has("name")
              ? vrai(item.get("name"))
                ? yamlNameText(item.get("name"))
                : unmarked(item.get("name"))
              : `<play #${pi + 1}>`,
            line: ligne,
          };
          const enfants: Dict[] = [];
          for (const section of ["pre_tasks", "tasks", "post_tasks", "handlers"]) {
            const v = item.get(section);
            if (!item.has(section) || !Array.isArray(v)) continue;
            const sl = localiserCle(texte, section, curseur);
            curseur = sl + 1;
            const [taches, c] = tachesYaml(texte, v, curseur, section === "handlers" ? "handler" : "task");
            curseur = c;
            enfants.push({ kind: "section", name: section, line: sl, children: taches });
          }
          if (enfants.length) play["children"] = enfants;
          items.push(play);
        } else {
          const nomVal = vrai(item.get("name")) ? item.get("name") : "";
          const mod = vrai(moduleAnsible(item)) ? moduleAnsible(item) : "";
          const tn = vrai(nomVal)
            ? yamlNameText(nomVal)
            : vrai(mod)
              ? yamlNameText(mod)
              : `<task #${pi + 1}>`;
          let l: number;
          if (vrai(nomVal)) l = localiserNom(texte, yamlNameText(nomVal), curseur);
          else if (vrai(mod)) l = localiserCle(texte, yamlNameText(mod), curseur);
          else l = curseur;
          curseur = l + 1;
          items.push({ kind: "task", name: tn, line: l });
        }
      });
    } else if (doc instanceof Map) {
      let curseur = 1;
      for (const [cle, val] of doc) {
        const ligne = localiserCle(texte, strYaml(cle), curseur);
        curseur = ligne + 1;
        const noeud: Dict = {
          kind: Array.isArray(val) || val instanceof Map ? "section" : "key",
          name: strYaml(cle),
          line: ligne,
        };
        if (
          Array.isArray(val) &&
          typeof cle === "string" &&
          ["tasks", "handlers", "pre_tasks", "post_tasks"].includes(cle)
        ) {
          const [taches] = tachesYaml(texte, val, ligne + 1, cle === "handlers" ? "handler" : "task");
          if (taches.length) noeud["children"] = taches;
        }
        items.push(noeud);
      }
    }
  }
  return items;
}

/** Plan d'un langage (liste vide pour un langage inconnu) ; une exception devient l'élément `outline_failed`. */
export function outline(texte: string, langage: string, maxDepth = 4, fidele = true): Dict[] {
  try {
    switch (langage) {
      case "python":
        return pythonOutline(texte, maxDepth, fidele);
      case "javascript":
      case "typescript":
        return outlineJs(texte);
      case "robot":
        return outlineRobot(texte);
      case "bash":
        return outlineBash(texte);
      case "yaml":
        return outlineYaml(texte);
      case "json":
        return outlineJson(texte);
      case "markdown":
        return outlineMarkdown(texte, maxDepth, fidele);
      default:
        return [];
    }
  } catch (e) {
    const x = e as Error;
    const m = /^(\w+): ([\s\S]*)$/u.exec(x.message);
    const type = m?.[1] ?? x.name;
    const message = m?.[2] ?? x.message;
    return [{ kind: "error", name: "outline_failed", line: 1, message: `${type}: ${message}` }];
  }
}

/** `list_symbols` : liste plate (genre, nom, lignes), erreurs écartées. */
export function listerSymboles(texte: string, langage: string, fidele = true): Dict[] {
  const plats: Dict[] = [];
  const marcher = (items: readonly Dict[]): void => {
    for (const it of items) {
      if (it["kind"] === "error") continue;
      const ligne = it["line"] ?? 0;
      plats.push({ kind: it["kind"], name: it["name"], line: ligne, end_line: it["end_line"] ?? ligne });
      if (Object.hasOwn(it, "children")) marcher(it["children"] as Dict[]);
    }
  };
  marcher(outline(texte, langage, 99, fidele));
  return plats;
}

/** `find_definition` : symboles du nom exact. */
export function trouverDefinition(texte: string, langage: string, nom: string): Dict[] {
  return listerSymboles(texte, langage).filter((s) => s["name"] === nom);
}

function normRobot(s: string): string {
  return s.toLowerCase().replaceAll("_", " ").replaceAll("-", " ").trim();
}

function parLigne(texte: string, nettoye: string, nom: string, max: number): Dict[] {
  const trouve = matcher(compilePattern(`\\b${escapeLiteral(nom)}\\b`));
  const orig = textLines(texte);
  const net = textLines(nettoye);
  const sortie: Dict[] = [];
  for (let i = 0; i < Math.min(orig.length, net.length); i++)
    if (trouve(net[i] as string)) {
      sortie.push({ line: i + 1, text: safeSlice(orig[i] as string, 0, 200).trimEnd() });
      if (sortie.length >= max) break;
    }
  return sortie;
}

/** A symbol name the references search accepts once `_`, `-` and spaces are left out: letters and digits. */
const NAME = /^[\p{L}\p{N}]+$/u;

/** `find_references` : lignes où `nom` apparaît comme identifiant (hors chaînes et commentaires selon le langage). */
export function trouverReferences(texte: string, langage: string, nom: string, max = 200): Dict[] {
  const net = nom.replaceAll("_", "").replaceAll("-", "").replaceAll(" ", "");
  if (!nom || !NAME.test(net)) return [];
  if (langage === "python") return pythonReferences(texte, nom, max);
  if (langage === "javascript" || langage === "typescript")
    return parLigne(texte, sansChainesNiCommentaires(texte), nom, max);
  if (langage === "bash") {
    const sansCommentaires = texte.replace(/(^|\s)#[^\r\n]*/gu, (tout: string, tete: string) => {
      return tete + " ".repeat(tout.length - tete.length);
    });
    return parLigne(texte, sansChainesNiCommentaires(sansCommentaires), nom, max);
  }
  if (langage === "robot") {
    const cible = normRobot(nom);
    const sortie: Dict[] = [];
    textLines(texte).forEach((ln, i) => {
      if (sortie.length >= max) return;
      if (normRobot(ln).includes(cible)) sortie.push({ line: i + 1, text: safeSlice(ln, 0, 200).trimEnd() });
    });
    return sortie;
  }
  return parLigne(texte, texte, nom, max);
}

const ORDRE_RESUME = [
  "class",
  "function",
  "method",
  "test",
  "keyword",
  "task",
  "play",
  "section",
  "import",
  "key",
  "h1",
  "h2",
];

/** `summarize_structure` : décompte des genres du plan (profondeur 3). */
export function resumer(texte: string, langage: string): string {
  const items = outline(texte, langage, 3);
  if (!items.length) return `(${langage}: no outline available)`;
  const comptes = new Map<unknown, number>();
  const compter = (its: readonly Dict[]): void => {
    for (const it of its) {
      comptes.set(it["kind"], (comptes.get(it["kind"]) ?? 0) + 1);
      if (Object.hasOwn(it, "children")) compter(it["children"] as Dict[]);
    }
  };
  compter(items);
  const parts = ORDRE_RESUME.filter((k) => comptes.get(k)).map(
    (k) => `${comptes.get(k)} ${k}${k.endsWith("s") ? "es" : "s"}`,
  );
  return parts.join(", ") || "(empty)";
}
