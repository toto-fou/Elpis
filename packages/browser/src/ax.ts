// SPDX-License-Identifier: MIT
/** packages/browser/src/ax.ts — AX memory of sites as the routes see it: normalised URLs, DOM tree, ASCII rendering, statistics (credentials given by the caller, from the vault) and purges, legacy `ax_credentials` rows included. */
import { errorMessage, journalDe, Places, readEach, safeSlice, urlsplit, warnThrottled } from "@elpis/common";
import { configFile, envInt } from "@elpis/config";
import { castFloat, greatest } from "@elpis/db";
import type { Executeur } from "@elpis/db";
import { neutraliserJetonsRole, neutraliserMarqueursTour } from "@elpis/security";
import type { z } from "zod";

import { axNodeRowSchema, axNodeCountSchema, axSelectorRowSchema, axSumSchema } from "./ax-rows-schema";
import { parseChatMessageText } from "./tool-call-schema";
import { warnNameOnly } from "./trace";

export const log = (): ReturnType<typeof journalDe> => journalDe("ax");

/** This process's AX writes go through one at a time. */
export const axLock = new Places();

const ID_DANS_CHEMIN: readonly (readonly [RegExp, string])[] = [
  [/\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=\/|$)/gu, "/*"],
  [/\/[A-Z][A-Z0-9]{1,9}-\p{Nd}+(?=\/|$)/gu, "/*"],
  [/\/[a-f0-9]{8,}(?=\/|$)/gu, "/*"],
  [/\/\p{Nd}{3,}(?=\/|$)/gu, "/*"],
];
const IP_PRIVEE =
  /^(10\.\p{Nd}{1,3}\.\p{Nd}{1,3}\.\p{Nd}{1,3}|172\.(1[6-9]|2\p{Nd}|3[0-1])\.\p{Nd}{1,3}\.\p{Nd}{1,3}|192\.168\.\p{Nd}{1,3}\.\p{Nd}{1,3}|127\.\p{Nd}{1,3}\.\p{Nd}{1,3}\.\p{Nd}{1,3}|169\.254\.\p{Nd}{1,3}\.\p{Nd}{1,3})$/u;
const IP_QUELCONQUE = /^(\p{Nd}{1,3}\.){3}\p{Nd}{1,3}$/u;
const USES_PARAMS: ReadonlySet<string> = new Set([
  "",
  "ftp",
  "hdl",
  "prospero",
  "http",
  "imap",
  "https",
  "shttp",
  "rtsp",
  "rtsps",
  "rtspu",
  "sip",
  "sips",
  "mms",
  "sftp",
  "tel",
]);

/** `app.ax_site_aliases` as a port to alias map; none when the configuration cannot be read. */
function aliasesDeSites(): Map<string, string> {
  try {
    return new Map(Object.entries(configFile().app.ax_site_aliases));
  } catch (e) {
    warnThrottled("[browser] site aliases unreadable, none applied", e);
    return new Map();
  }
}

function dedupToutesIp(): boolean {
  try {
    return configFile().app.ax_dedup_any_ip;
  } catch (e) {
    warnThrottled("[browser] dedup setting unreadable, disabled", e);
    return false;
  }
}

/** The port's alias, a private IP (or any IPv4 if configured) reduced to `:port`, else the netloc in lower case. */
function normaliserSite(netloc: string): string {
  if (!netloc) return "";
  let hote = netloc;
  let port = "";
  const i = netloc.lastIndexOf(":");
  if (i >= 0) [hote, port] = [netloc.slice(0, i), netloc.slice(i + 1)];
  hote = hote.toLowerCase().trim();
  port = port.trim();
  if (port) {
    const alias = aliasesDeSites().get(port);
    if (alias !== undefined) return alias;
  }
  if (IP_PRIVEE.test(hote) || (IP_QUELCONQUE.test(hote) && dedupToutesIp())) return port ? `:${port}` : ":_";
  return netloc.toLowerCase();
}

/** Path without the `;params` of its last segment, for the schemes that have them. */
function cheminUrlparse(scheme: string, chemin: string): string {
  if (!USES_PARAMS.has(scheme) || !chemin.includes(";")) return chemin;
  const i = chemin.includes("/") ? chemin.indexOf(";", chemin.lastIndexOf("/")) : chemin.indexOf(";");
  return i < 0 ? chemin : chemin.slice(0, i);
}

/** Stable `(site, chemin)`: opaque IDs of the path turned into `/*`, doubled or trailing `/` removed. */
export function normalizeUrl(url: string): [string, string] {
  if (!url) return ["", "/"];
  try {
    const u = urlsplit(url);
    const site = normaliserSite(u.netloc || "");
    let chemin = cheminUrlparse(u.scheme, u.path) || "/";
    for (const [motif, remplacement] of ID_DANS_CHEMIN) chemin = chemin.replace(motif, remplacement);
    chemin = chemin.replace(/\/+/g, "/");
    if (chemin.length > 1 && chemin.endsWith("/")) chemin = chemin.slice(0, -1);
    return [site, chemin || "/"];
  } catch (e) {
    warnNameOnly("[browser] url not normalized", e);
    return ["", "/"];
  }
}

/** Exact origin (scheme, host, port) of an http(s) URL, empty otherwise: key of site credentials, with no alias nor IP reduction. */
export function exactOrigin(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : "";
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return "";
  }
}

/** A site credential as the console shows it: login name, exact origin, uses; never a value. */
export interface SiteCredential {
  readonly username: string | null;
  readonly origin: string;
  readonly use_count: number;
}

/** Known credential of an AX site (secret of the viewing account's vault), else `undefined`. */
export type SiteCredentials = (site: string) => SiteCredential | undefined;

// ── Reading ──────────────────────────────────────────────────────────────

export type Selector = z.infer<typeof axSelectorRowSchema>;

export interface DomNode {
  id: number;
  parent_id: number | null;
  role: string;
  name: string;
  node_type: string;
  region_tag: string | null;
  node_key: string;
  verified_count: number;
  last_ok: number | null;
  stale: boolean;
  selectors: Selector[];
  children: DomNode[];
}

export interface PageDom {
  roots: DomNode[];
  byId: Map<number, DomNode>;
}

/** A node's best selectors (success rate, successes, strategy). */
export async function topSelecteurs(x: Executeur, idNoeud: number, limite: number): Promise<Selector[]> {
  const d = x.dialecte;
  const rows = await x.all(
    `SELECT strategy, value, success_count, failure_count FROM ax_selectors WHERE node_id = ? ORDER BY (${castFloat("success_count", d)} / ${greatest(["success_count + failure_count", "1"], d)}) DESC, success_count DESC, strategy ASC LIMIT ?`,
    [idNoeud, limite],
  );
  return readEach(axSelectorRowSchema, rows, "[browser] ax_selectors row");
}

/** By path, the roots and the index of nodes, children attached in row order. */
export async function loadDomTree(
  x: Executeur,
  site: string,
  options: { path?: string | null; includeStale?: boolean } = {},
): Promise<Map<string, PageDom>> {
  const out = new Map<string, PageDom>();
  if (!site) return out;
  try {
    const filtre = options.includeStale ? "" : " AND stale = 0";
    const colonnes =
      "SELECT id, path, parent_id, node_type, region_tag, role, name, node_key, verified_count, last_ok, stale FROM ax_nodes";
    const ordre = "parent_id ASC NULLS FIRST";
    const lignes =
      options.path !== undefined && options.path !== null
        ? await x.all(`${colonnes} WHERE site = ? AND path = ?${filtre} ORDER BY ${ordre}, role, name`, [
            site,
            options.path,
          ])
        : await x.all(`${colonnes} WHERE site = ?${filtre} ORDER BY path, ${ordre}, role, name`, [site]);
    for (const r of readEach(axNodeRowSchema, lignes, "[browser] ax_nodes row")) {
      let page = out.get(r.path);
      if (page === undefined) {
        page = { roots: [], byId: new Map() };
        out.set(r.path, page);
      }
      page.byId.set(r.id, {
        id: r.id,
        parent_id: r.parent_id,
        role: r.role,
        name: r.name,
        node_type: r.node_type,
        region_tag: r.region_tag,
        node_key: r.node_key,
        verified_count: r.verified_count,
        last_ok: r.last_ok,
        stale: r.stale,
        selectors: r.node_type === "element" ? await topSelecteurs(x, r.id, 3) : [],
        children: [],
      });
    }
    for (const page of out.values()) {
      for (const noeud of page.byId.values()) {
        const parent = noeud.parent_id === null ? undefined : page.byId.get(noeud.parent_id);
        if (parent === undefined) page.roots.push(noeud);
        else parent.children.push(noeud);
      }
    }
  } catch (e) {
    log().warn(`[ax] load_dom_tree failed: ${errorMessage(e)}`);
  }
  return out;
}

/** Paths sorted with `/` first, then in UTF-16 order. */
function cheminsTries(chemins: Iterable<string>): string[] {
  return [...chemins].sort((a, b) => Number(a !== "/") - Number(b !== "/") || (a < b ? -1 : a > b ? 1 : 0));
}

// ── Rendering for the model: the memory is shared between accounts and fed by the pages ──

const ROLES_ARIA: ReadonlySet<string> = new Set(
  (
    "alert alertdialog application article banner blockquote button caption cell checkbox code columnheader " +
    "combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form " +
    "generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu " +
    "menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation " +
    "progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider " +
    "spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer " +
    "toolbar tooltip tree treegrid treeitem"
  ).split(" "),
);
const NOM_MAX = 80;
const CHEMIN_MAX = 120;
/** Write cap of `recordAction`: no recorded selector is dropped at rendering. */
const SELECTEUR_MAX = 300;
const INVISIBLES = /\p{Cf}+/gu;
const NON_IMPRIMABLES = /[\p{Cc}\u2028\u2029]+/gu;
const CHEVRON_DE_BALISE = /<(?!\s*(?:=|[0-9](?![xX])))/gu;

function borner(texte: string, max: number): string {
  return texte.length <= max ? texte : `${safeSlice(texte, 0, max - 1)}…`;
}

/** A known ARIA role, else `generic`: the column comes from a page attribute or a tool argument. */
export function inertRole(role: unknown): string {
  const r = String(role ?? "")
    .trim()
    .toLowerCase();
  return ROLES_ARIA.has(r) ? r : "generic";
}

/** A value the model can copy as it is: `>`, `"` and XPath comparisons kept, nothing that opens a tag or a line. */
function valeurInerte(valeur: string): string {
  return valeur.replace(INVISIBLES, "").replace(NON_IMPRIMABLES, " ").replace(CHEVRON_DE_BALISE, "&lt;");
}

/** Inert and bounded name or label, `&` and `"` kept: a single line, no tag nor marker. */
export function inertName(nom: unknown): string {
  const inerte = neutraliserMarqueursTour(neutraliserJetonsRole(valeurInerte(String(nom ?? ""))));
  return borner(inerte.trim(), NOM_MAX);
}

/** Inert and bounded path or site. */
export function inertPath(chemin: unknown): string {
  return borner(valeurInerte(String(chemin ?? "")), CHEMIN_MAX);
}

/** Selector returned as it is by `pw_memory`: inert value, dropped (`null`) beyond the write cap. */
export function inertSelector<T extends { value?: unknown }>(sel: T | null | undefined): T | null {
  if (!sel) return null;
  const v = valeurInerte(String(sel.value ?? ""));
  return v.length > SELECTEUR_MAX ? null : { ...sel, value: v };
}

/** DSL target returned by `pw_memory`: inert, dropped (`null`) beyond the cap. */
export function inertTarget(cible: unknown): string | null {
  if (cible === null || cible === undefined) return null;
  const v = valeurInerte(String(cible));
  return v.length > SELECTEUR_MAX + NOM_MAX ? null : v;
}

function libelleElement(n: DomNode): string {
  return `${inertRole(n.role)} "${inertName(n.name)}"`;
}

function libelleNoeud(n: DomNode): string {
  return n.name ? libelleElement(n) : inertRole(n.role);
}

/** Compact selector for the model, with its success rate from two tries on; text cut (the service looks for a substring), `""` for what a cut would break or an unknown role. */
export function renderSelector(sel: Selector): string {
  const sc = sel.success_count;
  const total = sc + sel.failure_count;
  const tag = total >= 2 ? `(${sc}/${total}, ${Math.trunc((100 * sc) / Math.max(total, 1))}%)` : "";
  const val = valeurInerte(sel.value);
  let base: string;
  if (sel.strategy === "role_name") {
    const i = val.indexOf("|");
    const role = (i < 0 ? val : val.slice(0, i)).toLowerCase();
    if (role && !ROLES_ARIA.has(role)) return "";
    base = i < 0 ? `role=${role} name=""` : `role=${role} name="${safeSlice(val.slice(i + 1), 0, NOM_MAX)}"`;
  } else if (sel.strategy === "text" || sel.strategy === "label" || sel.strategy === "placeholder") {
    base = `${sel.strategy}="${safeSlice(val, 0, NOM_MAX)}"`;
  } else {
    if (val.length > SELECTEUR_MAX) return "";
    base = `${sel.strategy}=${val}`;
  }
  return `${base} ${tag}`.trim();
}

/** Best renderable selector of a node, `""` if none. */
function premierSelecteur(n: DomNode): string {
  return n.selectors.map((s) => renderSelector(s)).find((r) => r) ?? "";
}

/** `|-` / `` `- `` branches, selectors under the elements, use count beyond one verification. */
function rendreSousArbre(noeud: DomNode, lignes: string[], dernier: boolean, prefixes: string[]): void {
  const retrait = prefixes.join("");
  const branche = dernier ? "`- " : "|- ";
  const vc = noeud.verified_count || 0;
  const usage = vc > 1 ? ` [used ${vc}x]` : "";
  if (noeud.node_type === "region") {
    lignes.push(`${retrait}${branche}${libelleNoeud(noeud)}${usage}`);
  } else {
    lignes.push(`${retrait}${branche}${libelleElement(noeud)}${usage}`);
    const prefixeSel = retrait + (dernier ? "   " : "|  ");
    for (const sel of noeud.selectors) {
      const rendu = renderSelector(sel);
      if (rendu) lignes.push(`${prefixeSel}- ${rendu}`);
    }
  }
  const suivants = [...prefixes, dernier ? "   " : "|  "];
  noeud.children.forEach((enfant, i) => {
    rendreSousArbre(enfant, lignes, i === noeud.children.length - 1, suivants);
  });
}

/** DOM tree of all known (not stale) pages, truncated at `maxChars`; no credential hint any more (the vault announces them in the `<secrets>` block). */
export async function renderFullDomForPrompt(
  x: Executeur,
  site: string,
  maxChars = 6000,
  _proprietaire = "",
): Promise<string> {
  if (!site) return "";
  const dom = await loadDomTree(x, site);
  if (dom.size === 0) return "";
  let elements = 0;
  for (const page of dom.values())
    for (const n of page.byId.values()) if (n.node_type === "element") elements++;
  const lignes = [
    `KNOWN UI: ${inertPath(site)}`,
    `(${elements} elements across ${dom.size} paths, full DOM hierarchy)`,
    "",
  ];
  for (const chemin of cheminsTries(dom.keys())) {
    const racines = dom.get(chemin)?.roots ?? [];
    if (racines.length === 0) continue;
    lignes.push(`[${inertPath(chemin)}]`);
    racines.forEach((r, i) => {
      rendreSousArbre(r, lignes, i === racines.length - 1, ["  "]);
    });
    lignes.push("");
  }
  const sortie = lignes.join("\n").trimEnd();
  return sortie.length > maxChars ? `${safeSlice(sortie, 0, maxChars)}\n... (truncated)` : sortie;
}

// ── Injection into the prompt (context assembly) ────────────────────────

const URL_DANS_TEXTE = /https?:\/\/[^\s"'<>`]+/gu;
const SESSION_DANS_RESULTAT = /"session_id"\s*:\s*"([a-zA-Z0-9_-]{6,})"/u;

/** Normalised sites of the `http(s)://` URLs of the text, without duplicates, in order. */
export function detectSitesFromText(text: string | null | undefined): string[] {
  if (!text) return [];
  const out = new Set<string>();
  for (const m of text.matchAll(URL_DANS_TEXTE)) {
    const [site] = normalizeUrl(m[0]);
    if (site) out.add(site);
  }
  return [...out];
}

/** Reads the current URL of a session from the account's browser service (tool host); `null` on any failure. */
export type LireUrlSession = (sessionId: string, signal?: AbortSignal) => Promise<string | null>;

/** Last Playwright session cited by a tool result, then its current URL through `lire`; `null` on any failure. */
export async function detectSessionUrl(
  messages: readonly unknown[] | null | undefined,
  owner: string,
  lire: LireUrlSession,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!messages || messages.length === 0) return null;
  let sessionId: string | null = null;
  for (const m of messages.slice(-40).reverse()) {
    const c = parseChatMessageText(m);
    if (c === undefined) return null;
    if (c === null) continue;
    const trouve = SESSION_DANS_RESULTAT.exec(c);
    if (trouve) {
      sessionId = trouve[1] ?? null;
      break;
    }
  }
  if (!sessionId || !owner) return null;
  try {
    return await lire(sessionId, signal);
  } catch {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
}

/** Minimum signal before a site is injected: `AX_INJECT_MIN_SIGNAL` read at load; unset, unreadable or 0 gives 3. */
export const AX_INJECT_MIN_SIGNAL = envInt(process.env, "AX_INJECT_MIN_SIGNAL") || 3;

/** Verifications of the transitions + elements that are not stale; the threshold itself if the read fails. */
export async function siteSignal(x: Executeur, site: string): Promise<number> {
  try {
    const t = await x.get("SELECT COALESCE(SUM(verified_count), 0) AS v FROM ax_transitions WHERE site = ?", [
      site,
    ]);
    const n = await x.get(
      "SELECT COUNT(*) AS n FROM ax_nodes WHERE site = ? AND node_type = 'element' AND stale = 0",
      [site],
    );
    return axSumSchema.parse(t).v + axNodeCountSchema.parse(n).n;
  } catch (e) {
    warnThrottled("[browser] site signal unreadable, threshold used", e);
    return AX_INJECT_MIN_SIGNAL;
  }
}

/** Ancestors, siblings and descendants (two levels) of the last used element of the page. */
export async function renderFocusedDomForPrompt(
  x: Executeur,
  site: string,
  currentPath: string,
  options: { currentNodeId?: number | null; maxChars?: number; owner?: string } = {},
): Promise<string> {
  const maxChars = options.maxChars ?? 3000;
  if (!site || !currentPath) return "";
  const page = (await loadDomTree(x, site, { path: currentPath })).get(currentPath);
  if (page === undefined || page.byId.size === 0)
    return `KNOWN UI: ${inertPath(site)}\nFOCUSED ON: [${inertPath(currentPath)}] (no DOM recorded yet, use pw_page(op='inspect') to discover)`;
  const byId = page.byId;
  let courant: DomNode | undefined;
  if ((options.currentNodeId ?? 0) !== 0 && byId.has(options.currentNodeId as number))
    courant = byId.get(options.currentNodeId as number);
  else
    courant = [...byId.values()]
      .filter((n) => n.node_type === "element")
      .sort((a, b) => (b.last_ok || 0) - (a.last_ok || 0))[0];
  if (courant === undefined) return renderFullDomForPrompt(x, site, maxChars);
  const lignes = [
    `KNOWN UI: ${inertPath(site)}`,
    `FOCUSED ON: [${inertPath(currentPath)}] ${libelleElement(courant)}`,
    "",
  ];
  const ancetres: DomNode[] = [];
  for (let n = courant; ancetres.length < 2;) {
    const parent = n.parent_id === null ? undefined : byId.get(n.parent_id);
    if (parent === undefined) break;
    ancetres.push(parent);
    n = parent;
  }
  if (ancetres.length) {
    lignes.push("Path to here (ancestors):");
    [...ancetres.reverse(), courant].forEach((n, i) => {
      lignes.push(
        `${"  ".repeat(i + 1)}\`- ${libelleNoeud(n)}${n === courant ? "  *** YOU ARE HERE ***" : ""}`,
      );
    });
    lignes.push("");
  }
  const parent = (courant.parent_id ?? 0) !== 0 ? byId.get(courant.parent_id as number) : undefined;
  if (parent !== undefined) {
    const freres = parent.children.filter((c) => c.id !== courant.id);
    if (freres.length) {
      lignes.push("Siblings (same parent):");
      for (const f of freres) {
        const sel = premierSelecteur(f);
        lignes.push(`  - ${libelleElement(f)}${sel ? `  [${sel}]` : ""}`);
      }
      lignes.push("");
    }
  }
  const descendants: [DomNode, number][] = [];
  const descendre = (n: DomNode, profondeur: number): void => {
    if (profondeur >= 2) return;
    for (const c of n.children) {
      descendants.push([c, profondeur + 1]);
      descendre(c, profondeur + 1);
    }
  };
  descendre(courant, 0);
  if (descendants.length) {
    lignes.push("Below (1-2 hops):");
    for (const [d, profondeur] of descendants) {
      const retrait = "  ".repeat(profondeur);
      lignes.push(`${retrait}- ${libelleElement(d)}`);
      const sel = premierSelecteur(d);
      if (sel) lignes.push(`${retrait}     ${sel}`);
    }
    lignes.push("");
  }
  const sortie = lignes.join("\n").trimEnd();
  return sortie.length > maxChars ? `${safeSlice(sortie, 0, maxChars)}\n... (truncated)` : sortie;
}

/** Nothing below the signal threshold; full map on the first call, then a view focused on the current page. */
export async function renderSiteContextual(
  x: Executeur,
  site: string,
  options: { currentPath?: string | null; maxChars?: number; iteration?: number; owner?: string } = {},
): Promise<string> {
  const maxChars = options.maxChars ?? 4000;
  const owner = options.owner ?? "";
  if (!site) return "";
  if (AX_INJECT_MIN_SIGNAL > 0 && (await siteSignal(x, site)) < AX_INJECT_MIN_SIGNAL) return "";
  if ((options.iteration ?? 0) === 0) return renderFullDomForPrompt(x, site, maxChars, owner);
  if (options.currentPath)
    return renderFocusedDomForPrompt(x, site, options.currentPath, { maxChars, owner });
  return renderFullDomForPrompt(x, site, maxChars, owner);
}

/** A REAL value of the database as a number, `null` kept. */
function reel(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

/** Known sites and their counters; credentials given by the caller (vault of the viewing account), none without it. */
export async function listSitesWithStats(
  x: Executeur,
  identifiants: SiteCredentials | null = null,
): Promise<Record<string, unknown>[]> {
  try {
    const lignes = await x.all(
      `SELECT n.site,
              SUM(CASE WHEN n.node_type='element' AND n.stale=0 THEN 1 ELSE 0 END) AS elements,
              SUM(CASE WHEN n.node_type='region' THEN 1 ELSE 0 END) AS regions,
              COUNT(DISTINCT n.path) AS paths,
              MAX(n.last_ok) AS last_activity
         FROM ax_nodes n
        GROUP BY n.site
        ORDER BY last_activity DESC`,
    );
    const out: Record<string, unknown>[] = [];
    for (const r of lignes) {
      const site = r["site"] as string;
      const trans = await x.get("SELECT COUNT(*) AS n FROM ax_transitions WHERE site = ?", [site]);
      const cred = identifiants?.(site);
      out.push({
        site,
        elements: r["elements"] || 0,
        regions: r["regions"] || 0,
        paths: r["paths"] || 0,
        transitions: trans ? trans["n"] : 0,
        has_credentials: cred !== undefined,
        cred_username: cred ? cred.username : null,
        cred_origin: cred ? cred.origin : null,
        cred_use_count: cred ? cred.use_count : 0,
        last_activity: reel(r["last_activity"]),
      });
    }
    return out;
  } catch (e) {
    log().warn(`[ax] list_sites_with_stats failed: ${errorMessage(e)}`);
    return [];
  }
}

/** Whether the memory holds a node of this site; a failed read is logged and answers no. */
export async function siteKnown(x: Executeur, site: string): Promise<boolean> {
  if (!site) return false;
  try {
    return (await x.get("SELECT 1 AS n FROM ax_nodes WHERE site = ? LIMIT 1", [site])) !== undefined;
  } catch (e) {
    log().warn(`[ax] site_known failed: ${errorMessage(e)}`);
    return false;
  }
}

// ── Writing ──────────────────────────────────────────────────────────────

export interface Removals {
  nodes: number;
  selectors: number;
  transitions: number;
  credentials: number;
}

/** Removes the site's nodes, selectors and transitions (credentials are left alone); `{error}` on failure. */
export async function deleteSite(
  x: Executeur,
  site: string,
): Promise<{ deleted: Removals } | { error: string }> {
  if (!site) return { deleted: { nodes: 0, selectors: 0, transitions: 0, credentials: 0 } };
  try {
    const d = await axLock.run(async () => {
      const sel = await x.get(
        "SELECT COUNT(*) AS n FROM ax_selectors s JOIN ax_nodes n ON s.node_id = n.id WHERE n.site = ?",
        [site],
      );
      await x.run("DELETE FROM ax_selectors WHERE node_id IN (SELECT id FROM ax_nodes WHERE site = ?)", [
        site,
      ]);
      const tr = (await x.run("DELETE FROM ax_transitions WHERE site = ?", [site])).changes;
      const nd = (await x.run("DELETE FROM ax_nodes WHERE site = ?", [site])).changes;
      return { nodes: nd, selectors: Number(sel?.["n"] ?? 0), transitions: tr, credentials: 0 };
    });
    log().info(
      `[ax] delete_site ${site}: nodes=${d.nodes} selectors=${d.selectors} trans=${d.transitions} creds=${d.credentials}`,
    );
    return { deleted: d };
  } catch (e) {
    log().warn(`[ax] delete_site failed: ${errorMessage(e)}`);
    return { error: errorMessage(e) };
  }
}

/** Site by site; a site that fails is not counted. */
export async function deleteSitesBulk(
  x: Executeur,
  sites: readonly string[],
): Promise<{ deleted: Removals & { sites_processed: number } }> {
  const bilan = { nodes: 0, selectors: 0, transitions: 0, credentials: 0, sites_processed: 0 };
  for (const s of sites) {
    const r = await deleteSite(x, s);
    if ("deleted" in r) {
      bilan.nodes += r.deleted.nodes;
      bilan.selectors += r.deleted.selectors;
      bilan.transitions += r.deleted.transitions;
      bilan.credentials += r.deleted.credentials;
      bilan.sites_processed += 1;
    }
  }
  return { deleted: bilan };
}

/** Marks as stale the site's elements that are not yet (refreshed at their next use). */
export async function markSiteStale(
  x: Executeur,
  site: string,
): Promise<{ marked: number } | { error: string }> {
  if (!site) return { marked: 0 };
  try {
    const n = await axLock.run(
      async () =>
        (
          await x.run(
            "UPDATE ax_nodes SET stale = 1, stale_at = ? WHERE site = ? AND node_type = 'element' AND stale = 0",
            [Date.now() / 1000, site],
          )
        ).changes,
    );
    log().info(`[ax] mark_site_stale ${site}: ${n} elements marked`);
    return { marked: n };
  } catch (e) {
    log().warn(`[ax] mark_site_stale failed: ${errorMessage(e)}`);
    return { error: errorMessage(e) };
  }
}

/** Site credentials of a deleted account, all sites together; number of rows removed. */
export async function deleteOwnerCredentials(x: Executeur, proprietaire: string): Promise<number> {
  if (!proprietaire) return 0;
  return (await axLock.run(() => x.run("DELETE FROM ax_credentials WHERE owner = ?", [proprietaire])))
    .changes;
}

/** Empties all the AX tables (administration). */
export async function wipeAll(x: Executeur): Promise<{ deleted: Removals } | { error: string }> {
  try {
    const d = await axLock.run(async () => {
      const selectors = (await x.run("DELETE FROM ax_selectors")).changes;
      const transitions = (await x.run("DELETE FROM ax_transitions")).changes;
      const nodes = (await x.run("DELETE FROM ax_nodes")).changes;
      const credentials = (await x.run("DELETE FROM ax_credentials")).changes;
      return { nodes, selectors, transitions, credentials };
    });
    log().warn(
      `[ax] WIPE ALL: nodes=${d.nodes} selectors=${d.selectors} trans=${d.transitions} creds=${d.credentials}`,
    );
    return { deleted: d };
  } catch (e) {
    log().warn(`[ax] wipe_all failed: ${errorMessage(e)}`);
    return { error: errorMessage(e) };
  }
}
