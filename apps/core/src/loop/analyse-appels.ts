// SPDX-License-Identifier: MIT
/** apps/core/src/loop/analyse-appels.ts — appels d'outils écrits en texte (Qwen, GLM, `<function=…>`, JSON), nettoyage de leur balisage visible et réflexion gardée sur chaque étape. */
import {
  bestEffort,
  estDict,
  IntegerTooLongError,
  parseJsonLongInts,
  parseStoredJson,
  safeSlice,
  stringifyExactInts,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import { argumentsTooDeep } from "../context/history-message";
import { journal } from "../journal";

const log = journal("boucle.analyse-appels");

/** Diagnostic d'un appel détecté mais illisible, relu par la boucle juste après `extractToolCalls`. */
export let LAST_PARSE_DIAGNOSTIC = "";

const PARSE_DIAGNOSTIC_MSG =
  "A tool call was detected in your reply but could not be parsed " +
  "(invalid JSON/markup). Re-issue it in EXACTLY this format, one valid " +
  "JSON object per block, with no text between the braces and nothing else in your reply:\n" +
  '<tool_call>{"name": "<tool_name>", "arguments": {<key>: <value>}}</tool_call>';

export type AppelTexte = [unknown, unknown];

/** White space between pieces of markup: the Unicode White_Space property. */
const B = "\\p{White_Space}";
const NOM = "[\\p{L}\\p{N}_.\\-]";
const FIN_PY = "(?=\\n?$)";
const GLM_NAME_RE = new RegExp(`^${NOM}{1,128}$`, "u");
const GLM_ARG_RE = /(?i:<arg_key>)(.*?)(?i:<\/arg_key>)\s*(?i:<arg_value>)(.*?)(?i:<\/arg_value>)/gsu;
const ARG_KEY_RE = /(?i:<arg_key>)/u;
const TOOL_CALL_BLOCK_RE = /<tool_call>(.*?)<\/tool_call>/gsu;
const FUNCTION_RE = new RegExp(`<function=(${NOM}+)>(.*?)(?:</function>|${FIN_PY})`, "gsu");
const PARAMETER_RE = new RegExp(`<parameter=(${NOM}+)>(.*?)(?:</parameter>|${FIN_PY})`, "gsu");
const DEBUT_APPEL_JSON = new RegExp(`^\\{${B}*"(?:name|tool_call)"`, "u");

/** JSON text an engine wrote in its reply: an integer beyond 2^53 as a `bigint`, a bare NaN or Infinity as null; a SyntaxError when the text is no JSON, a RangeError when an integer in it cannot be read exactly (more than 4,300 digits, nesting too deep). */
export function parseCallJson(text: string): unknown {
  return parseStoredJson(text, parseJsonLongInts);
}

/** Why JSON cannot be read exactly: an integer of more than 4,300 digits, or nesting too deep for the exact reader. */
export type UnreadableReason = "digits" | "depth";

/** The reason a RangeError of the exact reader gives. */
export function unreadableReason(e: RangeError): UnreadableReason {
  return e instanceof IntegerTooLongError ? "digits" : "depth";
}

/** Arguments of a call written as text whose JSON cannot be read exactly, refused by the loop as on the native channel; `text`: the JSON it was found in (the arguments, one of their values, or the whole call); `key`: the argument at fault when the parser knows it. */
export class UnreadableArguments {
  readonly text: string;
  readonly reason: UnreadableReason;
  readonly key: string | null;
  constructor(text: string, reason: UnreadableReason, key: string | null) {
    this.text = text;
    this.reason = reason;
    this.key = key;
  }
}

/** Arguments whose JSON cannot be read exactly: an object nested deeper than the loop runs as read plainly (refused, never run, its argument named), anything else unreadable. */
function notExact(text: string, reason: UnreadableReason, plain: unknown): unknown {
  return reason === "depth" && estDict(plain) && argumentsTooDeep(plain)
    ? plain
    : new UnreadableArguments(text, reason, null);
}

/** JSON text read like an engine reply; `undefined` when it is no JSON, `exact` false when it cannot be read exactly (`valeur` is then its plain reading, enough to name the calls to refuse). */
function lire(
  text: string,
):
  { valeur: unknown; exact: true } | { valeur: unknown; exact: false; reason: UnreadableReason } | undefined {
  try {
    return { valeur: parseCallJson(text), exact: true };
  } catch (e) {
    if (e instanceof RangeError)
      return { valeur: parseStoredJson(text), exact: false, reason: unreadableReason(e) };
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
}

/** Corps GLM-4.5/4.6 : `nom <arg_key>k</arg_key><arg_value>v</arg_value>…`, valeurs dé-JSON-ifiées si possible. */
export function parseGlmToolBlock(block: string): AppelTexte | null {
  const m = ARG_KEY_RE.exec(block);
  const head = (m ? block.slice(0, m.index) : block).trim();
  const name = (head.split(/\r\n|\n|\r/u)[0] ?? "").trim();
  if (!name || !GLM_NAME_RE.test(name)) return null;
  const args = new Map<string, unknown>();
  for (const [, k, v] of block.matchAll(GLM_ARG_RE)) {
    const valeur = (v ?? "").trim();
    const key = (k ?? "").trim();
    const lu = lire(valeur);
    if (lu?.exact === false) return [name, new UnreadableArguments(valeur, lu.reason, key)];
    args.set(key, lu === undefined ? valeur : lu.valeur);
  }
  return [name, Object.fromEntries(args)];
}

/** Un seul `\n` (ou `\r\n`) retiré en tête et en fin ; une valeur sans saut de ligne est strippée. */
export function stripParamValue(v: string): string {
  if (!v.includes("\n")) return v.trim();
  let s = v.startsWith("\r\n") ? v.slice(2) : v.startsWith("\n") ? v.slice(1) : v;
  s = s.endsWith("\r\n") ? s.slice(0, -2) : s.endsWith("\n") ? s.slice(0, -1) : s;
  return s;
}

const CLOTURE_DEBUT = new RegExp(`^${B}*\`\`\`(?i:json)?${B}*`, "u");
const CLOTURE_FIN = new RegExp(`(?<!${B})${B}*\`\`\`${B}*${FIN_PY}`, "u");
const BALISE_TOOL_CALL = /<\/?tool_call>/gu;
const BORDS_JSON = "` \n\r\t";

/** Texte libre prêt pour la lecture JSON : clôture ```json et balises `<tool_call>` retirées. */
export function cleanJsonText(text: string): string {
  let s = text.trim();
  s = s.replace(CLOTURE_DEBUT, "");
  s = s.replace(CLOTURE_FIN, "");
  s = s.replace(BALISE_TOOL_CALL, "");
  let debut = 0;
  let fin = s.length;
  while (debut < fin && BORDS_JSON.includes(s[debut]!)) debut++;
  while (fin > debut && BORDS_JSON.includes(s[fin - 1]!)) fin--;
  return s.slice(debut, fin);
}

function normArgs(args: unknown): unknown {
  if (typeof args === "string") {
    const lu = lire(args);
    if (lu === undefined) return { value: args };
    if (!lu.exact) return notExact(args, lu.reason, lu.valeur);
    args = lu.valeur;
  }
  return estDict(args) ? args : {};
}

/** Reads `obj` into `trouves`; `true` only when the whole value is made of calls; `illisible`: the arguments of each call when the JSON `obj` comes from cannot be read exactly (its calls are refused). */
function processObj(obj: unknown, trouves: AppelTexte[], illisible: UnreadableArguments | null): boolean {
  const args = (v: unknown): unknown =>
    illisible === null ? normArgs(v) : notExact(illisible.text, illisible.reason, v);
  if (estDict(obj)) {
    if (Object.hasOwn(obj, "tool_call")) {
      const tc = obj["tool_call"];
      if (!estDict(tc) || !Object.hasOwn(tc, "name")) return false;
      trouves.push([tc["name"], args(Object.hasOwn(tc, "arguments") ? tc["arguments"] : {})]);
      return true;
    }
    if (!Object.hasOwn(obj, "name")) return false;
    if (Object.hasOwn(obj, "arguments")) trouves.push([obj["name"], args(obj["arguments"])]);
    else if (Object.hasOwn(obj, "parameters")) trouves.push([obj["name"], args(obj["parameters"])]);
    else return false;
    return true;
  }
  return Array.isArray(obj) && obj.length > 0 && obj.every((x) => processObj(x, trouves, illisible));
}

function argumentsField(obj: Record<string, unknown>): unknown {
  return Object.hasOwn(obj, "arguments")
    ? obj["arguments"]
    : Object.hasOwn(obj, "parameters")
      ? obj["parameters"]
      : {};
}

function argumentsDeBloc(obj: Record<string, unknown>): unknown {
  const args = argumentsField(obj);
  if (typeof args !== "string") return args;
  const lu = lire(args);
  return lu === undefined ? {} : lu.exact ? lu.valeur : notExact(args, lu.reason, lu.valeur);
}

/** Appels en balisage explicite : blocs `<tool_call>` (JSON ou GLM), sinon `<function=…>` ; les blocs illisibles vont dans `blocsRates`. */
function lireBalisage(text: string, blocsRates: string[]): AppelTexte[] {
  const trouves: AppelTexte[] = [];
  for (const [, brut] of text.matchAll(TOOL_CALL_BLOCK_RE)) {
    const block = (brut ?? "").trim();
    let lu = false;
    const json = lire(block);
    const obj = json?.valeur;
    if (estDict(obj) && Object.hasOwn(obj, "name")) {
      trouves.push([
        obj["name"],
        json?.exact === false ? notExact(block, json.reason, argumentsField(obj)) : argumentsDeBloc(obj),
      ]);
      lu = true;
    }
    if (!lu) {
      const glm = parseGlmToolBlock(block);
      if (glm) {
        trouves.push(glm);
        lu = true;
      }
    }
    if (!lu) {
      blocsRates.push(block);
      log.warn(
        `[tool_parsing] unparsable <tool_call> block (neither JSON nor GLM-XML) ignored (${block.length} ` +
          `chars): ${safeSlice(block, 0, 120)}…`,
      );
    }
  }
  if (trouves.length) return trouves;

  for (const [, nom, corps] of text.matchAll(FUNCTION_RE)) {
    const params = new Map<string, string>();
    for (const [, cle, valeur] of (corps ?? "").matchAll(PARAMETER_RE))
      params.set(cle ?? "", stripParamValue(valeur ?? ""));
    const plein = (corps ?? "").trim();
    trouves.push([nom, params.size === 0 && plein ? { input: plein } : Object.fromEntries(params)]);
  }
  return trouves;
}

const SEPARATEUR_JSON = new RegExp(`(?:${B}|;)*`, "uy");

/** End of the object or array that opens at `debut` (one past its closing bracket, strings skipped), or `null` when it never closes. */
function valueEnd(texte: string, debut: number): number | null {
  let depth = 0;
  for (let i = debut; i < texte.length; i++) {
    const c = texte[i];
    if (c === '"') {
      for (i++; i < texte.length && texte[i] !== '"'; i++) if (texte[i] === "\\") i++;
    } else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return null;
}

/** Appels d'une réponse qui n'est que JSON nu (objets séparés par des blancs ou `;`) ; un seul morceau étranger, clôture de code comprise, en fait du texte. */
function lireJsonEntier(text: string): { appels: AppelTexte[]; debutRate: boolean } {
  const nu = text.replace(BALISE_TOOL_CALL, "").trim();
  const appels: AppelTexte[] = [];
  let pos = 0;
  for (;;) {
    SEPARATEUR_JSON.lastIndex = pos;
    SEPARATEUR_JSON.exec(nu);
    pos = SEPARATEUR_JSON.lastIndex;
    if (pos >= nu.length) return { appels, debutRate: false };
    if (nu[pos] !== "{" && nu[pos] !== "[") return { appels: [], debutRate: false };
    const fin = valueEnd(nu, pos);
    const json = fin === null ? undefined : lire(nu.slice(pos, fin));
    if (fin === null || json === undefined)
      return { appels: [], debutRate: DEBUT_APPEL_JSON.test(safeSlice(nu.slice(pos), 0, 40)) };
    const illisible = json.exact ? null : new UnreadableArguments(nu.slice(pos, fin), json.reason, null);
    if (!processObj(json.valeur, appels, illisible)) return { appels: [], debutRate: false };
    pos = fin;
  }
}

/** Appels d'une réponse qui n'est QUE des appels (balisage explicite ou JSON nu), sinon `null` : du JSON ou des balises dans la prose sont du texte. */
export function extractToolCalls(text: string | null | undefined): AppelTexte[] | null {
  LAST_PARSE_DIAGNOSTIC = "";
  if (!text) return null;
  const blocsRates: string[] = [];
  const debut = debutBalisageFinal(text);
  if (debut !== null && !text.slice(0, debut).trim()) {
    const trouves = lireBalisage(text, blocsRates);
    if (trouves.length) return trouves;
  }
  const { appels, debutRate } = lireJsonEntier(text);
  if (appels.length) return appels;
  if (debutRate)
    log.warn(`[tool_parsing] unparsable JSON call, no tool call extracted (${safeSlice(text, 0, 120)}…)`);
  if (blocsRates.length || debutRate) LAST_PARSE_DIAGNOSTIC = PARSE_DIAGNOSTIC_MSG;
  return null;
}

const TC = "(?i:tool_call)";
const FN = "(?i:function)";
const NETTOYAGES: readonly RegExp[] = [
  new RegExp(`<${TC}>.*?</${TC}>`, "gsu"),
  new RegExp(`<${FN}=[^>]*>.*?</${FN}>`, "gsu"),
  new RegExp(`<${TC}>.*$`, "su"),
  new RegExp(`<${FN}=[^>]*>.*$`, "su"),
  new RegExp(`</?${TC}>`, "gu"),
  new RegExp(`</?${FN}(?:=[^>]*)?>`, "gu"),
  /<\/?(?i:parameter)(?:=[^>]*)?>/gu,
  /<\/?(?i:arg_key)>/gu,
  /<\/?(?i:arg_value)>/gu,
];

/** Arguments of a call written as text, as the arguments text of a native call: JSON with each long integer's digits; arguments that cannot be read exactly keep their JSON, which the loop refuses. */
export function callArgumentsText(args: unknown): string {
  return args instanceof UnreadableArguments ? args.text : stringifyExactInts(args);
}

/** Arguments of a call written as text, for the native call made of it: decoded arguments nested deeper than the loop runs as they are (refused, never written), any other as `callArgumentsText` writes them. */
export function nativeCallArguments(args: unknown): unknown {
  return argumentsTooDeep(args) ? args : callArgumentsText(args);
}

/** Le texte sans aucun bloc ni balise d'appel d'outil (y compris un bloc resté ouvert en fin de flux). */
export function stripToolCallMarkup<T extends string | null | undefined>(text: T): T {
  if (!text) return text;
  let s: string = text;
  for (const re of NETTOYAGES) s = s.replace(re, "");
  return s.trim() as T;
}

/** The assistant step with the reasoning that produced it (tool-call markup removed), kept so engines get it back on every later request; unchanged without reasoning. */
export function withStepReasoning(step: Dict, thinking: string | null | undefined): Dict {
  const reasoning = stripToolCallMarkup(thinking || "").trim();
  return reasoning ? { ...step, reasoning_content: reasoning } : step;
}

const SEGMENT_APPEL = new RegExp(`<${TC}>.*?</${TC}>|<${FN}=[^>]*>(?:.*?</${FN}>|.*$)|</?${TC}>`, "gsu");

/** Indice du balisage d'appel qui termine le texte, `null` si autre chose le suit ; un `<tool_call>` non fermé n'avale pas la prose qui vient après. */
function debutBalisageFinal(text: string): number | null {
  let debut: number | null = null;
  let fin = 0;
  for (const m of text.matchAll(SEGMENT_APPEL)) {
    if (debut === null || text.slice(fin, m.index).trim()) debut = m.index;
    fin = m.index + m[0].length;
  }
  return debut !== null && !text.slice(fin).trim() ? debut : null;
}

/** Appels du balisage explicite qui termine une prose (réflexion, moteur sans parseur d'outils) ; suivi d'autre chose, c'est une citation. */
export function extractTrailingToolCalls(text: string | null | undefined): AppelTexte[] | null {
  if (!text) return null;
  const debut = debutBalisageFinal(text);
  if (debut === null) return null;
  const trouves = lireBalisage(text.slice(debut), []);
  return trouves.length ? trouves : null;
}

const BALISE_APPEL = new RegExp(`(<${TC}>)|(</${TC}>)|<${FN}=(${NOM}+)>|</${FN}>`, "gu");
const CORPS_FONCTION = new RegExp(`^${B}*(?:$|<(?i:parameter)=)`, "u");
const CORPS_BLOC = new RegExp(
  `^${B}*(?:$|\\{(?:${B}*"name"${B}*:${B}*"(${NOM}+)")?|<${FN}=(${NOM}+)>|(${NOM}+)${B}*(?:$|<(?i:arg_key)>))`,
  "u",
);

/** Nom de l'appel où le texte s'arrête, balise ouverte jamais refermée hors bloc de code (`""` si le nom n'est pas encore écrit) ; sinon `null`. */
export function openCallAtEnd(text: string): string | null {
  let bloc: number | null = null;
  let fonction: { nom: string; corps: number } | null = null;
  let ouverture = 0;
  for (const m of text.matchAll(BALISE_APPEL)) {
    const fin = m.index + m[0].length;
    if (m[1]) [bloc, fonction, ouverture] = [fin, null, m.index];
    else if (m[2]) [bloc, fonction] = [null, null];
    else if (m[3]) [fonction, ouverture] = [{ nom: m[3], corps: fin }, m.index];
    else fonction = null;
  }
  if (text.slice(0, ouverture).split("```").length % 2 === 0) return null;
  if (fonction) return CORPS_FONCTION.test(text.slice(fonction.corps)) ? fonction.nom : null;
  if (bloc === null) return null;
  const corps = CORPS_BLOC.exec(text.slice(bloc));
  return corps ? (corps[1] ?? corps[2] ?? corps[3] ?? "") : null;
}

/** Traces de balisage d'appel (ouvrantes ou fermantes) ; pas de drapeau `g` : `test` sans état. */
export const TOOL_MARKUP_TRACE_RE = new RegExp(`</?${TC}>|</?${FN}(?:=[^>]*)?>|</(?i:parameter)>`, "u");

const PUR_TOOL_CALL = new RegExp(`^${B}*<${TC}>.*?</${TC}>${B}*$`, "su");
const PUR_FUNCTION = new RegExp(`^${B}*<${FN}=[^>]+>.*?</${FN}>${B}*$`, "su");

/** Texte qui n'est qu'une tentative d'appel (bloc `<tool_call>`, `<function=…>`, ou JSON pur). */
export function looksLikePureToolCallText(rawText: string | null | undefined): boolean {
  if (!rawText) return false;
  const s = rawText.trim();
  if (!s) return false;
  return PUR_TOOL_CALL.test(s) || PUR_FUNCTION.test(s) || lire(cleanJsonText(s)) !== undefined;
}

const MARQUE_APPEL = new RegExp(`<${TC}>|<${FN}=`, "u");

/** Appels piégés à la fin du raisonnement (balisage explicite seulement), restreints aux noms connus, au format OpenAI. */
export function recoverToolCallsFromReasoning(
  reasoningText: string | null | undefined,
  knownNames: ReadonlySet<string> | null = null,
): Record<string, unknown>[] {
  if (!reasoningText || !MARQUE_APPEL.test(reasoningText)) return [];
  let rec =
    bestEffort("[loop] reasoning tool-call recovery", () => extractTrailingToolCalls(reasoningText)) ?? null;
  if (!rec) return [];
  if (knownNames !== null) {
    rec = rec.filter(([n]) => typeof n === "string" && knownNames.has(n));
    if (!rec.length) return [];
  }
  return rec.map(([n, a], i) => ({
    id: `call_${i}`,
    type: "function",
    function: { name: n, arguments: nativeCallArguments(a) },
  }));
}
