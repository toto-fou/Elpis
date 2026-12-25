// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/code/autres.ts — plans sans tree-sitter de code_intel.py : JavaScript/TypeScript, Robot Framework, Bash (expressions régulières), JSON et Markdown. */
import { parseJsonNonFinite } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { nestedDeeperThan } from "@elpis/contracts/nesting";

import { escapeLiteral } from "../pattern";
import { lineStarts, textLines } from "../lines";

function groupe(c: RegExpExecArray, nom: string): string | undefined {
  return c.groups?.[nom];
}

function finDe(c: RegExpExecArray): number {
  return c.index + c[0].length;
}

/** Numéros de ligne en une passe pour une suite de positions croissantes ou non. */
class Lignes {
  private readonly debuts: number[];
  private readonly fin: number;

  constructor(texte: string) {
    this.fin = texte.length;
    this.debuts = lineStarts(texte);
  }

  /** Position du début de la ligne `n` (1…), ou la fin du texte au-delà. */
  debut(n: number): number {
    return this.debuts[Math.max(0, n - 1)] ?? this.fin;
  }

  de(pos: number): number {
    let [lo, hi] = [0, this.debuts.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.debuts[mid] as number) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }
}

const JS_FUNC = new RegExp(
  String.raw`^[ \t]*(?<exp>export\s+(?:default\s+)?)?(?<async>async\s+)?function(?<gen>\s*\*)?\s+(?<name>[A-Za-z_$][\p{L}\p{N}_$]*)\s*\((?<args>[^)]*)\)`,
  "gmu",
);
const JS_ARROW = new RegExp(
  String.raw`^[ \t]*(?<exp>export\s+(?:default\s+)?)?(?:const|let|var)\s+(?<name>[A-Za-z_$][\p{L}\p{N}_$]*)\s*(?::\s*[^=]+?)?=\s*(?<async>async\s+)?(?:\((?<args>[^)]*)\)|(?<arg1>[A-Za-z_$][\p{L}\p{N}_$]*))\s*=>`,
  "gmu",
);
const JS_CLASS = new RegExp(
  String.raw`^[ \t]*(?<exp>export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+(?<name>[A-Za-z_$][\p{L}\p{N}_$]*)(?:\s+extends\s+(?<base>[A-Za-z_$][\p{L}\p{N}_$.]*))?`,
  "gmu",
);
const JS_IMPORT = new RegExp(
  String.raw`^[ \t]*(?:import\s+.+?from\s+['"](?<mod>[^'"]+)['"]|import\s+['"](?<mod2>[^'"]+)['"]|const\s+.+?=\s*require\(['"](?<mod3>[^'"]+)['"]\))`,
  "gmu",
);
const JS_TEST = new RegExp(
  "^[ \\t]*(?<kind>describe|it|test)\\s*\\(\\s*['\"`](?<name>[^'\"`]+)['\"`]",
  "gmu",
);
const JS_METHOD = new RegExp(
  String.raw`^[ \t]*(?<async>async\s+)?(?<gs>get\s+|set\s+)?(?<gen>\*\s*)?(?<name>[A-Za-z_$#][\p{L}\p{N}_$]*)\s*\((?<args>[^)]*)\)\s*\{`,
  "gmu",
);

/** `_find_class_body_end_pos` (`ligne` faux) ou `_find_block_end` (`ligne` vrai) : accolade fermante, chaînes et commentaires sautés. */
function finDeBloc(texte: string, accolade: number, lignes: Lignes, ligne: boolean): number {
  const n = texte.length;
  if (accolade >= n || texte[accolade] !== "{") return ligne ? lignes.de(accolade) : accolade;
  let profondeur = 0;
  let i = accolade;
  let chaine: string | null = null;
  let bloc = false;
  let commentaire = false;
  while (i < n) {
    const c = texte[i] as string;
    if (commentaire) {
      if (c === "\n" || c === "\r") commentaire = false;
      i++;
      continue;
    }
    if (bloc) {
      if (c === "*" && texte[i + 1] === "/") {
        bloc = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (chaine !== null) {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === chaine) chaine = null;
      else if (ligne && (c === "\n" || c === "\r") && chaine !== "`") chaine = null;
      i++;
      continue;
    }
    if (c === "/" && i + 1 < n) {
      if (texte[i + 1] === "/") {
        commentaire = true;
        i += 2;
        continue;
      }
      if (texte[i + 1] === "*") {
        bloc = true;
        i += 2;
        continue;
      }
    }
    if (c === '"' || c === "'" || c === "`") {
      chaine = c;
      i++;
      continue;
    }
    if (c === "{") profondeur++;
    else if (c === "}") {
      profondeur--;
      if (profondeur === 0) return ligne ? lignes.de(i) : i;
    }
    i++;
  }
  return ligne ? lignes.de(accolade) : n;
}

/** `_extract_js_class_methods`. */
function methodesJs(corps: string, decalage: number, texte: string, lignes: Lignes): Dict[] {
  const SAUTER = new Set([
    "if",
    "for",
    "while",
    "switch",
    "return",
    "throw",
    "do",
    "try",
    "catch",
    "finally",
    "else",
    "constructor",
  ]);
  const vues = new Set<number>();
  const sortie: Dict[] = [];
  for (const c of corps.matchAll(JS_METHOD)) {
    const nom = groupe(c, "name") as string;
    if (SAUTER.has(nom) && nom !== "constructor") continue;
    const ligne = lignes.de(decalage + c.index);
    if (vues.has(ligne)) continue;
    vues.add(ligne);
    const accolade = decalage + corps.indexOf("{", finDe(c));
    const fin = accolade > decalage ? finDeBloc(texte, accolade, lignes, true) : ligne;
    const gs = (groupe(c, "gs") ?? "").trim();
    let kind = "method";
    if (gs === "get") kind = "getter";
    else if (gs === "set") kind = "setter";
    if (nom === "constructor") kind = "constructor";
    const sig =
      (groupe(c, "async") ? "async " : "") +
      (gs ? gs + " " : "") +
      (groupe(c, "gen") ? "*" : "") +
      nom +
      "(" +
      (groupe(c, "args") ?? "").trim() +
      ")";
    sortie.push({ kind, name: nom, line: ligne, end_line: fin, signature: sig });
  }
  return sortie;
}

/** `_outline_javascript` : imports (80 premières lignes), fonctions, flèches, classes et méthodes, blocs de test. */
export function outlineJs(texte: string): Dict[] {
  const lignes = new Lignes(texte);
  const items: Dict[] = [];
  const vues = new Set<number>();
  const tete = textLines(texte).slice(0, 80).join("\n");
  for (const c of tete.matchAll(JS_IMPORT)) {
    const mod = groupe(c, "mod") || groupe(c, "mod2") || groupe(c, "mod3");
    if (mod) items.push({ kind: "import", name: mod, line: lignes.de(c.index) });
  }
  for (const c of texte.matchAll(JS_FUNC)) {
    const ligne = lignes.de(c.index);
    if (vues.has(ligne)) continue;
    vues.add(ligne);
    const accolade = texte.indexOf("{", finDe(c));
    items.push({
      kind: "function",
      name: groupe(c, "name"),
      line: ligne,
      end_line: accolade > 0 ? finDeBloc(texte, accolade, lignes, true) : ligne,
      signature:
        (groupe(c, "exp") ? "export " : "") +
        (groupe(c, "async") ? "async " : "") +
        "function" +
        (groupe(c, "gen") ?? "") +
        " " +
        groupe(c, "name") +
        "(" +
        (groupe(c, "args") ?? "").trim() +
        ")",
    });
  }
  for (const c of texte.matchAll(JS_ARROW)) {
    const ligne = lignes.de(c.index);
    if (vues.has(ligne)) continue;
    vues.add(ligne);
    let fin = ligne;
    const queue = Array.from(texte.slice(finDe(c), finDe(c) + 8000))
      .slice(0, 4000)
      .join("");
    const off = queue.indexOf("{");
    if (off >= 0 && Array.from(queue.slice(0, off)).length <= 4)
      fin = finDeBloc(texte, finDe(c) + off, lignes, true);
    const args = groupe(c, "args") ?? groupe(c, "arg1") ?? "";
    items.push({
      kind: "function",
      name: groupe(c, "name"),
      line: ligne,
      end_line: fin,
      signature:
        (groupe(c, "exp") ? "export " : "") +
        "const " +
        groupe(c, "name") +
        " = " +
        (groupe(c, "async") ? "async " : "") +
        "(" +
        args.trim() +
        ") => …",
    });
  }
  for (const c of texte.matchAll(JS_CLASS)) {
    const ligne = lignes.de(c.index);
    if (vues.has(ligne)) continue;
    vues.add(ligne);
    const accolade = texte.indexOf("{", finDe(c));
    const fin = accolade > 0 ? finDeBloc(texte, accolade, lignes, true) : ligne;
    const debutCorps = accolade > 0 ? accolade + 1 : finDe(c);
    const finCorps = accolade > 0 ? finDeBloc(texte, accolade, lignes, false) : finDe(c);
    const methodes = methodesJs(texte.slice(debutCorps, finCorps), debutCorps, texte, lignes);
    const base = groupe(c, "base");
    const item: Dict = {
      kind: "class",
      name: groupe(c, "name"),
      line: ligne,
      end_line: fin,
      signature:
        (groupe(c, "exp") ? "export " : "") + "class " + groupe(c, "name") + (base ? " extends " + base : ""),
    };
    if (methodes.length) item["children"] = methodes;
    items.push(item);
  }
  let tests = 0;
  for (const c of texte.matchAll(JS_TEST)) {
    const ligne = lignes.de(c.index);
    if (vues.has(ligne)) continue;
    items.push({ kind: groupe(c, "kind"), name: groupe(c, "name"), line: ligne });
    if (++tests >= 200) break;
  }
  return items
    .map((x, i) => [x, i] as const)
    .sort((a, b) => (a[0]["line"] as number) - (b[0]["line"] as number) || a[1] - b[1])
    .map(([x]) => x);
}

const DEUX_BLANCS = /\s{2,}|\t+/u;
const RF_SECTION = new RegExp(
  String.raw`^\*+\s*(Settings|Variables|Test\s*Cases?|Keywords?|Tasks?|Comments?)\s*\*+`,
  "iu",
);

/** `_outline_robot` : sections, tests, tâches, mots-clés, réglages et variables. */
export function outlineRobot(texte: string): Dict[] {
  const items: Dict[] = [];
  let courante: string | null = null;
  let item: Dict | null = null;
  let noeud: Dict | null = null;
  const vider = (): void => {
    if (item !== null && noeud !== null) {
      ((noeud["children"] ??= []) as Dict[]).push(item);
      item = null;
    }
  };
  textLines(texte).forEach((ln, k) => {
    const i = k + 1;
    const net = ln.trimEnd();
    if (!net) return;
    const c = RF_SECTION.exec(net);
    if (c !== null && c.index === 0) {
      vider();
      let sec = (c[1] as string).toLowerCase().replaceAll(" ", "");
      if (sec.includes("testcase")) sec = "test_cases";
      else if (sec.includes("keyword")) sec = "keywords";
      else if (sec.includes("variable")) sec = "variables";
      else if (sec.includes("setting")) sec = "settings";
      else if (sec.includes("task")) sec = "tasks";
      noeud = { kind: "section", name: sec, line: i, children: [] };
      items.push(noeud);
      courante = sec;
      return;
    }
    if (courante === null) return;
    const debut = !ln.startsWith(" ") && !ln.startsWith("\t") && Boolean(net);
    if (debut && ["test_cases", "keywords", "tasks"].includes(courante)) {
      vider();
      item = {
        kind: courante === "test_cases" ? "test" : courante === "tasks" ? "task" : "keyword",
        name: net,
        line: i,
        end_line: i,
      };
    } else if (courante === "settings" && debut) {
      const s = DEUX_BLANCS.exec(net);
      const premier = s === null ? net : net.slice(0, s.index);
      const kind = ["library", "resource", "variables"].includes(premier.toLowerCase())
        ? "import"
        : "setting";
      (((noeud as Dict)["children"] ??= []) as Dict[]).push({ kind, name: net, line: i });
    } else if (courante === "variables" && debut) {
      (((noeud as Dict)["children"] ??= []) as Dict[]).push({
        kind: "variable",
        name: net.trimStart().split(/\s/u, 1)[0] ?? "",
        line: i,
      });
    } else if (item !== null) (item as Dict)["end_line"] = i;
  });
  vider();
  return items;
}

const BASH_FUNC = new RegExp(
  String.raw`^[ \t]*(?:function\s+)?(?<name>[A-Za-z_][\p{L}\p{N}_-]*)\s*\(\s*\)\s*\{`,
  "gmu",
);
const BASH_VAR = new RegExp(String.raw`^[ \t]*(?:export\s+|readonly\s+)?(?<name>[A-Z_][A-Z0-9_]+)=`, "gmu");

/** `_outline_bash` : fonctions (accolades comptées) et variables en majuscules hors des fonctions. */
export function outlineBash(texte: string): Dict[] {
  const lignes = new Lignes(texte);
  const items: Dict[] = [];
  const vues = new Set<number>();
  for (const c of texte.matchAll(BASH_FUNC)) {
    const ligne = lignes.de(c.index);
    if (vues.has(ligne)) continue;
    vues.add(ligne);
    let i = texte.indexOf("{", finDe(c) - 1);
    let profondeur = 0;
    let fin = ligne;
    if (i < 0) i = texte.length - 1;
    while (i < texte.length) {
      const x = texte[i];
      if (x === "{") profondeur++;
      else if (x === "}") {
        profondeur--;
        if (profondeur === 0) {
          fin = lignes.de(i);
          break;
        }
      }
      i++;
    }
    const nom = groupe(c, "name") as string;
    items.push({ kind: "function", name: nom, line: ligne, end_line: fin, signature: `${nom}()` });
  }
  const fonctions = items.slice();
  for (const c of texte.matchAll(BASH_VAR)) {
    const ligne = lignes.de(c.index);
    if (fonctions.some((it) => (it["line"] as number) < ligne && ligne <= (it["end_line"] as number)))
      continue;
    items.push({ kind: "variable", name: groupe(c, "name"), line: ligne });
  }
  return items
    .map((x, i) => [x, i] as const)
    .sort((a, b) => (a[0]["line"] as number) - (b[0]["line"] as number) || a[1] - b[1])
    .map(([x]) => x);
}

let derniersLignes: [string, Lignes] | null = null;

/** Lignes du texte (gardées pour les appels suivants sur le même texte). */
function lignesDe(texte: string): Lignes {
  if (derniersLignes === null || derniersLignes[0] !== texte) derniersLignes = [texte, new Lignes(texte)];
  return derniersLignes[1];
}

/** Première correspondance à partir de la ligne `pres` (recherche depuis le début de cette ligne). */
function depuisLigne(m: RegExp, texte: string, pres: number): number | null {
  const lignes = lignesDe(texte);
  m.lastIndex = lignes.debut(pres);
  const c = m.exec(texte);
  return c === null ? null : lignes.de(c.index);
}

/** `_yaml_locate_key` : première ligne `clé:` à partir de `pres`, sinon la dernière vue avant, sinon `pres`. */
export function localiserCle(texte: string, cle: string, pres = 1): number {
  if (!cle) return pres;
  const m = new RegExp(String.raw`^[ \t]*(?:- )?(?<k>${escapeLiteral(cle)})\s*:`, "gmu");
  const trouvee = depuisLigne(m, texte, pres);
  if (trouvee !== null) return trouvee;
  const lignes = lignesDe(texte);
  let meilleure = 0;
  m.lastIndex = 0;
  for (const c of texte.matchAll(m)) {
    const l = lignes.de(c.index);
    if (l >= pres) break;
    meilleure = l;
  }
  return meilleure || pres;
}

/** `_yaml_locate_name_value` : ligne `name: <valeur>` (guillemets tolérés) à partir de `pres`. */
export function localiserNom(texte: string, valeur: string, pres = 1): number {
  if (!valeur) return pres;
  const m = new RegExp(String.raw`^[ \t]*(?:- )?name\s*:\s*['"]?${escapeLiteral(valeur)}['"]?\s*$`, "gmu");
  return depuisLigne(m, texte, pres) ?? pres;
}

/** Nesting the outline reads: far above any real file, below the depth where `JSON.parse` with a reviver runs out of stack (some 2,300 levels). */
const OUTLINE_MAX_DEPTH = 1000;
/** Characters of an integer literal the outline shows: any 128-bit integer whole. */
const INTEGER_SHOWN_MAX = 40;

/** An integer literal of the file, kept as its source text: converting it would cost time without bound (a literal can hold millions of digits). */
class IntegerLiteral {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
}

/** An integer literal as an `IntegerLiteral`, any other value as `JSON.parse` reads it: the outline tells `int (1)` from `float (1)` (`1.0`). */
function integerLiteral(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === "number" && context?.source !== undefined && !/[.eE]/u.test(context.source)
    ? new IntegerLiteral(context.source)
    : value;
}

/** An integer literal as the outline shows it: whole up to `INTEGER_SHOWN_MAX` characters (`-0` as `0`), else its start and its digit count. */
function integerSpelling(source: string): string {
  if (source.length <= INTEGER_SHOWN_MAX) return source === "-0" ? "0" : source;
  const digits = source.length - (source.startsWith("-") ? 1 : 0);
  return `${source.slice(0, INTEGER_SHOWN_MAX)}…, ${digits} digits`;
}

function typeJson(v: unknown): string {
  if (v instanceof IntegerLiteral) return `int (${integerSpelling(v.source)})`;
  if (Array.isArray(v)) return `array (${v.length} items)`;
  if (typeof v === "string") return `string (${v.length} chars)`;
  if (typeof v === "boolean") return `bool (${v})`;
  if (v === null) return "null";
  if (typeof v === "number") return `float (${v})`;
  if (typeof v === "object") return `object (${Object.keys(v).length} keys)`;
  return String(v);
}

/** V8's text for an unexpected token: the token, then the source around it, cut `TOKEN_CONTEXT` characters each side (`...` where cut). */
const UNEXPECTED_TOKEN = /^Unexpected token '([\s\S])', (\.{3})?"([\s\S]*)"(\.{3})? is not valid JSON$/u;
const TOKEN_CONTEXT = 10;

/** The offset of the token an "Unexpected token" message names, when the source it quotes occurs once in `text` and places the token without doubt. */
function unexpectedTokenOffset(text: string, message: string): number | undefined {
  const m = UNEXPECTED_TOKEN.exec(message);
  if (m === null) return undefined;
  const [, token = "", cutBefore, quoted = "", cutAfter] = m;
  const at = text.indexOf(quoted);
  if (at < 0 || text.includes(quoted, at + 1)) return undefined;
  if (cutBefore !== undefined || cutAfter !== undefined) {
    const index = cutBefore !== undefined ? TOKEN_CONTEXT : quoted.length - TOKEN_CONTEXT;
    return quoted[index] === token ? at + index : undefined;
  }
  const index = quoted.indexOf(token);
  return index >= 0 && index === quoted.lastIndexOf(token) ? at + index : undefined;
}

/** The line of a JSON syntax error: the one V8 names, else that of the token or of the end of input it reports; `undefined` when unsure. */
function errorLine(text: string, message: string): number | undefined {
  const named = /\(line (\d+) column \d+\)$/u.exec(message);
  if (named !== null) return Number(named[1]);
  const offset =
    message === "Unexpected end of JSON input" ? text.length : unexpectedTokenOffset(text, message);
  return offset === undefined ? undefined : lignesDe(text).de(offset);
}

/** The top-level keys of a JSON file with their type and size; a read failure as one `error` item, without a line when none is certain. */
export function outlineJson(texte: string): Dict[] {
  let donnees: unknown;
  try {
    if (nestedDeeperThan(parseJsonNonFinite(texte), OUTLINE_MAX_DEPTH)) {
      const message = `Nested deeper than ${OUTLINE_MAX_DEPTH} levels: too deep to outline.`;
      return [{ kind: "error", name: "json_error", message }];
    }
    donnees = parseJsonNonFinite(texte, integerLiteral);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const line = errorLine(texte, e.message);
    return [
      { kind: "error", name: "json_error", ...(line === undefined ? {} : { line }), message: e.message },
    ];
  }
  if (
    donnees !== null &&
    typeof donnees === "object" &&
    !Array.isArray(donnees) &&
    !(donnees instanceof IntegerLiteral)
  ) {
    const objet = donnees as Record<string, unknown>;
    return Object.keys(objet).map((k) => ({
      kind: "key",
      name: k,
      line: 1,
      type: typeJson(objet[k]),
    }));
  }
  if (Array.isArray(donnees))
    return [{ kind: "root", name: "<array>", line: 1, type: `array (${donnees.length} items)` }];
  return [{ kind: "root", name: "<value>", line: 1, type: typeJson(donnees) }];
}

/** Start of a heading: `.` takes any character (U+2028 included). */
const MD_TITRE = /^(#{1,6})\s+./su;

/** Text of a heading without its closing `#`s; a heading made of `#` only keeps one. */
function headingText(body: string): string {
  let end = body.length;
  while (body[end - 1] === "#") end--;
  return body.slice(0, end).trim() || body.slice(0, 1);
}

/** `_outline_markdown` : titres imbriqués, blocs de code ``` sautés. */
export function outlineMarkdown(texte: string, maxDepth = 4, fidele = true): Dict[] {
  const plats: { niveau: number; kind: string; name: string; line: number }[] = [];
  let code = false;
  textLines(texte).forEach((ln, k) => {
    if (ln.trim().startsWith("```")) {
      code = !code;
      return;
    }
    if (code) return;
    const c = MD_TITRE.exec(ln);
    if (c === null) return;
    const niveau = c[1]!.length;
    if (niveau > maxDepth) return;
    plats.push({ niveau, kind: `h${niveau}`, name: headingText(ln.slice(niveau).trim()), line: k + 1 });
  });
  const racine: Dict[] = [];
  const pile: [number, Dict][] = [];
  let dernier = 0;
  for (const h of plats) {
    const noeud: Dict = { kind: h.kind, name: h.name, line: h.line };
    while (pile.length && (pile[pile.length - 1] as [number, Dict])[0] >= h.niveau) pile.pop();
    if (fidele && dernier > 0 && h.niveau > dernier + 1)
      noeud["warning"] = `Heading level jumps from h${dernier} to h${h.niveau}.`;
    dernier = h.niveau;
    if (pile.length)
      (((pile[pile.length - 1] as [number, Dict])[1]["children"] ??= []) as Dict[]).push(noeud);
    else racine.push(noeud);
    pile.push([h.niveau, noeud]);
  }
  return racine;
}

/** What a blanked string or comment keeps of `c`: `c` itself when it ends a line (`\r`, `\n`), else a blank. */
function blankOf(c: string | undefined): string {
  return c === "\n" || c === "\r" ? c : " ";
}

/** `_strip_jsts_strings_comments` : chaînes et commentaires remplacés par des blancs (lignes et colonnes gardées). */
export function sansChainesNiCommentaires(texte: string): string {
  const r: string[] = [];
  const n = texte.length;
  let i = 0;
  while (i < n) {
    const c = texte[i] as string;
    if (c === "/" && texte[i + 1] === "/") {
      while (i < n && texte[i] !== "\n" && texte[i] !== "\r") {
        r.push(" ");
        i++;
      }
      continue;
    }
    if (c === "/" && texte[i + 1] === "*") {
      r.push("  ");
      i += 2;
      while (i < n - 1 && !(texte[i] === "*" && texte[i + 1] === "/")) {
        r.push(blankOf(texte[i]));
        i++;
      }
      if (i < n - 1) {
        r.push("  ");
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      r.push(" ");
      i++;
      while (i < n && texte[i] !== c) {
        if (texte[i] === "\\" && i + 1 < n) {
          r.push(` ${blankOf(texte[i + 1])}`);
          i += 2;
          continue;
        }
        r.push(blankOf(texte[i]));
        i++;
      }
      if (i < n) {
        r.push(" ");
        i++;
      }
      continue;
    }
    r.push(c);
    i++;
  }
  return r.join("");
}
