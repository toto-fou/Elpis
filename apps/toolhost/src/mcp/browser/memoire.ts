// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/memoire.ts — `pw_memory` : requêtes compactes sur la mémoire AX de la base de l'hôte (sites du compte, chemin connu, recherche, éléments d'une page). */
import type { Dict } from "@elpis/common";
import { errorMessage } from "@elpis/common";
import type { Base } from "@elpis/db";
import {
  inertPath,
  inertTarget,
  errPw,
  findPath,
  first,
  listSitesWithStats,
  loadDomTree,
  inertName,
  inertRole,
  searchNodes,
  inertSelector,
} from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import { clamp } from "./call";
import type { ServicesBrowser } from "./call";
import type { pwMemoryArgumentsSchema } from "./browser-arguments-schema";
import type { z } from "zod";

type MemoryArgs = z.output<typeof pwMemoryArgumentsSchema>;

/** `page` : éléments connus d'une page, fiables d'abord, plafonnés à `limit` (200 au plus). */
async function elementsDePage(ax: Base, site: string, chemin: string, limit: number): Promise<Dict> {
  const page = (await loadDomTree(ax, site, { path: chemin })).get(chemin);
  const elements: Dict[] = [];
  for (const n of page?.byId.values() ?? [])
    if (n.node_type === "element")
      elements.push({
        role: inertRole(n.role),
        name: inertName(n.name),
        region_tag: n.region_tag,
        verified_count: n.verified_count,
        stale: n.stale,
        selector: inertSelector(n.selectors[0]),
      });
  elements.sort(
    (p, q) =>
      Number(p["stale"]) - Number(q["stale"]) ||
      (Number(q["verified_count"]) || 0) - (Number(p["verified_count"]) || 0),
  );
  const cap = clamp(limit, 1, 200);
  return {
    op: "page",
    site,
    path: chemin,
    count: Math.min(elements.length, cap),
    truncated: elements.length > cap,
    elements: elements.slice(0, cap),
  };
}

/** `op` request on the AX memory; missing arguments are refused with their message. */
async function interroger(ax: Base, op: string, a: MemoryArgs): Promise<unknown> {
  const site = a.site;
  if (op === "sites") {
    // Sites venus des pages visitées : rendus inertes et bornés ; les identifiants sont au coffre (bloc `<secrets>`), jamais ici.
    const sites = (await listSitesWithStats(ax)).map((r) => ({ ...r, site: inertPath(r["site"]) }));
    return { op: "sites", count: sites.length, sites };
  }
  if (op === "path") {
    if (!site || !a.to_path) return errPw("path requires site= and to_path=");
    const r = await findPath(ax, site, a.to_path, a.from_path || null, clamp(a.max_depth, 1, 12));
    const steps = (r["steps"] as Dict[]).map((e) => ({
      ...e,
      from: inertPath(e["from"]),
      to: inertPath(e["to"]),
      action_role: inertRole(e["action_role"]),
      action_name: inertName(e["action_name"]),
      action_selector: inertSelector(e["action_selector"] as { value?: unknown } | null),
      action_target: inertTarget(e["action_target"]),
    }));
    return {
      op: "path",
      ...r,
      from_path: r["from_path"] ? inertPath(r["from_path"]) : r["from_path"],
      steps,
    };
  }
  if (op === "find") {
    if (!site || !a.query) return errPw("find requires site= and query=");
    const matches = (await searchNodes(ax, site, a.query, clamp(a.limit, 1, 100))).map((m) => ({
      ...m,
      path: inertPath(m["path"]),
      role: inertRole(m["role"]),
      name: inertName(m["name"]),
      selector: inertSelector(m["selector"] as { value?: unknown } | null),
    }));
    return { op: "find", site, query: a.query, count: matches.length, matches };
  }
  if (op === "page") {
    if (!site || !a.path) return errPw("page requires site= and path=");
    return elementsDePage(ax, site, a.path, a.limit);
  }
  return errPw(`unknown action ${JSON.stringify(op)}`, "use: sites|path|find|page");
}

/** `pw_memory` : sans session ni service navigateur ; mémoire AX éteinte (base de l'hôte absente) = refus. */
export function pwMemory(s: ServicesBrowser) {
  return async (a: MemoryArgs, _ctx: ContexteAppel): Promise<unknown> => {
    const op = first(a.action, a.op);
    if (!op)
      return errPw("action_required", "", {
        message: "pw_memory needs to know WHICH query to run.",
        fix: "pw_memory(action='sites'|'path'|'find'|'page'). action= (legacy synonym: op=) is required.",
      });
    const ax = s.ax();
    if (ax === null)
      return errPw(
        "ax memory unavailable",
        "backend.ax_memory failed to import in this process — check server logs for [ax] lines",
      );
    try {
      return await interroger(ax, op, a);
    } catch (e) {
      return errPw(`ax memory query failed: ${errorMessage(e)}`);
    }
  };
}
