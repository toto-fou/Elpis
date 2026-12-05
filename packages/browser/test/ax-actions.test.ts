// SPDX-License-Identifier: MIT
/** packages/browser/test/ax-actions.test.ts — mémoire AX écrite par les outils pw_* : scénarios du vrai Python (horloge fixée) rejoués sur SQLite et PostgreSQL, résultats et tables comparés. */
import { readFileSync } from "node:fs";

import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findPath, recordAction, recordInspection, searchNodes } from "../src/ax-actions";
import { echapperDsl, parseTargetDsl } from "../src/client";
import type { InspectedNodes } from "../src/client";

type Op = [string, ...unknown[]];
const V = JSON.parse(readFileSync(new URL("./vecteurs/navigateur_ax.json", import.meta.url), "utf-8")) as {
  scenarios: Op[][];
  sorties: { resultats: unknown[]; tables: Record<string, Dict[]> }[];
};
const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const TABLES: Record<string, string> = {
  ax_nodes:
    "id, site, path, parent_id, node_type, region_tag, role, name, node_key, verified_count, last_ok, stale, stale_at FROM ax_nodes ORDER BY id",
  ax_selectors:
    "node_id, strategy, value, success_count, failure_count, last_ok, last_fail FROM ax_selectors ORDER BY id",
  ax_transitions:
    "site, from_path, action_node_id, to_path, verified_count, last_ok FROM ax_transitions ORDER BY id",
  ax_credentials:
    "owner, site, username, password, last_ok, use_count FROM ax_credentials ORDER BY owner, site",
};

/** Tables relues comme le générateur : identifiants des nœuds renumérotés dans l'ordre d'insertion. */
async function tables(b: Base): Promise<Record<string, Dict[]>> {
  const out: Record<string, Dict[]> = {};
  for (const [t, requete] of Object.entries(TABLES)) out[t] = await b.all<Dict>(`SELECT ${requete}`);
  const rang = new Map((out["ax_nodes"] ?? []).map((n, i) => [n["id"], i + 1]));
  for (const [t, cle] of [
    ["ax_nodes", "id"],
    ["ax_nodes", "parent_id"],
    ["ax_selectors", "node_id"],
    ["ax_transitions", "action_node_id"],
  ] as const)
    for (const ligne of out[t] ?? []) ligne[cle] = rang.get(ligne[cle]) ?? ligne[cle];
  return out;
}

/** Wanted deviation: the vectors give nodes of free forms; `recordInspection` takes the `{role, name}` that `axExtractNodesFromInspect` reads from a service reply. */
function inspectionNodes(raw: unknown): InspectedNodes {
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const nodes = (Array.isArray(raw) ? raw : []).flatMap((n: unknown) => {
    const d = typeof n === "object" && n !== null ? (n as Dict) : {};
    return text(d["role"])
      ? [{ role: text(d["role"]), name: text(d["name"]) || text(d["accessible_name"]) || text(d["text"]) }]
      : [];
  });
  return { nodes, complete: true };
}

/** Wanted deviation: the service sends `tag`, `role` and `name` (texts) for every ancestor; the vectors give free forms, brought back to that one. */
function serviceAncestors(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  return raw.flatMap((n: unknown) =>
    typeof n === "object" && n !== null && !Array.isArray(n)
      ? [{ tag: text((n as Dict)["tag"]), role: text((n as Dict)["role"]), name: text((n as Dict)["name"]) }]
      : [],
  );
}

const TOTAL = 73;
const SKIPPED = 18;

/** Operations of the vectors that are not replayed, each with its reason (one line each). */
const NOT_REPLAYED: ((op: Op) => string | null)[] = [
  // The credential store left the AX memory (secrets vault): `save` and `get` have nothing to do.
  (op) => (op[0] === "save" || op[0] === "get" ? "credentials left the AX memory" : null),
  // Odd ancestors (`["x", 5]`) are skipped one by one now; the Python quirk "a node under a null parent is never found again" needs them to count.
  (op) => {
    const anc = op[0] === "action" ? (op[1] as Dict)["ancestors"] : null;
    return Array.isArray(anc) &&
      anc.length > 0 &&
      anc.every((n) => typeof n !== "object" || n === null || Array.isArray(n))
      ? "ancestors without any object"
      : null;
  },
];
const notReplayed = (op: Op): boolean => NOT_REPLAYED.some((why) => why(op) !== null);

/** Results that change because an operation above was not replayed (`scenario:operation`): the stale node that inspection would delete came from the skipped actions. */
const CHANGED_RESULTS = new Map<string, unknown>([["1:14", { revived: 0, deleted: 0 }]]);

async function jouer(b: Base, op: Op): Promise<unknown> {
  const [genre, ...a] = op;
  if (genre === "action") {
    const x = a[0] as Dict;
    return recordAction(b, {
      url: x["url"] as string,
      role: x["role"] as string,
      name: x["name"] as string,
      result: x["result"],
      locatorKw: x["locator_kw"] as Dict | null,
      urlBefore: x["url_before"] as string | null,
      ancestors: serviceAncestors(x["ancestors"]),
    });
  }
  if (genre === "inspection") return recordInspection(b, a[0] as string, inspectionNodes(a[1]));
  if (genre === "search") return searchNodes(b, a[0] as string, a[1] as string, a[2] as number);
  return findPath(b, a[0] as string, a[1] as string, a[2] as string | null, a[3] as number);
}

/** Écart voulu au Python (ecarts-python.md de la v0.1.2, outils web) : `find_path` donne la cible DSL de chaque étape et, sans départ, ne rend plus le trajet vide vers une page déjà source. */
function ecartChemin(op: Op, attendu: unknown): unknown {
  if (op[0] !== "path" || typeof attendu !== "object" || attendu === null) return attendu;
  const r = attendu as Dict;
  if (op[3] === null && r["found"] === true && r["depth"] === 0)
    return { found: false, site: r["site"], from_path: null, to_path: r["to_path"], depth: 0, steps: [] };
  const cible = (sel: Dict | null): string | null => {
    if (!sel) return null;
    const v = String(sel["value"]);
    if (sel["strategy"] !== "role_name") return `${String(sel["strategy"])}=${v}`;
    const [role, ...nom] = v.split("|");
    return nom.join("|") ? `role=${String(role)}|name=${echapperDsl(nom.join("|"))}` : `role=${String(role)}`;
  };
  const steps = (r["steps"] as Dict[]).map((e) => {
    const { verified_count: vc, ...debut } = e;
    return { ...debut, action_target: cible(e["action_selector"] as Dict | null), verified_count: vc };
  });
  return { ...r, steps };
}

/** The tables the vectors expect, without the credentials the AX memory no longer keeps. */
function withoutCredentials(
  expected: Record<string, Dict[]> | undefined,
): Record<string, Dict[]> | undefined {
  return expected === undefined ? expected : { ...expected, ax_credentials: [] };
}

describe("Python vectors of the written AX memory: what is replayed", () => {
  it("replays every operation except the credential ones and the ancestors without any object", () => {
    const all = V.scenarios.flat();
    expect([all.length, all.filter(notReplayed).length]).toEqual([TOTAL, SKIPPED]);
  });
});

describe.each(MOTEURS)("vecteurs Python de la mémoire AX écrite (%s)", (moteur) => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await t.fermer();
  });

  it.each(V.scenarios.map((s, k) => [k, s] as const))("scenario %i", async (k, scenario) => {
    const results: unknown[] = [];
    const kept: number[] = [];
    for (const [i, op] of scenario.entries()) {
      if (notReplayed(op)) continue;
      vi.setSystemTime((1_800_000_000 + 1000 * k + 10 * i + 0.25) * 1000);
      results.push(await jouer(t.base, op));
      kept.push(i);
    }
    const expected = V.sorties[k];
    const expectedResults = kept.map((i) =>
      CHANGED_RESULTS.has(`${k}:${i}`)
        ? CHANGED_RESULTS.get(`${k}:${i}`)
        : ecartChemin(scenario[i] as Op, expected?.resultats[i]),
    );
    expect(results).toEqual(expectedResults);
    expect(JSON.stringify(results)).toBe(JSON.stringify(expectedResults));
    // The tables only compare when every operation that is not a credential one was replayed.
    if (scenario.every((op) => !notReplayed(op) || op[0] === "save" || op[0] === "get"))
      expect(await tables(t.base)).toEqual(withoutCredentials(expected?.tables));
  });
});

describe.each(MOTEURS)("find_path propre au TS (%s)", (moteur) => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
  });
  afterEach(async () => {
    await t.fermer();
  });

  /** Geste réussi de `avant` vers `apres` sur le site d'essai. */
  const geste = (avant: string, apres: string, role: string, name: string, kw: Dict = {}): Promise<unknown> =>
    recordAction(t.base, {
      url: `https://s.example${apres}`,
      role,
      name,
      result: { status: "success" },
      locatorKw: kw,
      urlBefore: `https://s.example${avant}`,
    });

  it("sans départ : une étape au moins, même quand la page visée a ses propres transitions ; cible DSL rendue", async () => {
    await geste("/login", "/secure", "button", "Login");
    await geste("/secure", "/login", "link", "Logout", { css: "a.logout" });
    const r = await findPath(t.base, "s.example", "/secure", null, 6);
    expect(r).toMatchObject({ found: true, from_path: "/login", depth: 1 });
    expect(r["steps"]).toEqual([
      expect.objectContaining({
        from: "/login",
        to: "/secure",
        action_name: "Login",
        action_target: "role=button|name=Login",
      }),
    ]);
    expect(await findPath(t.base, "s.example", "/secure", "/secure", 6)).toMatchObject({
      found: true,
      depth: 0,
    });
  });

  it("cible DSL d'une étape dont le nom porte « | » : relue telle quelle par pw_act", async () => {
    await geste("/", "/docs", "link", "Docs | Produit");
    await geste("/docs", "/tri", "button", "Trier | name=prix");
    const r = await findPath(t.base, "s.example", "/tri", "/", 6);
    const cibles = (r["steps"] as Dict[]).map((e) => parseTargetDsl(e["action_target"] as string));
    expect(cibles).toEqual([
      { role: "link", name: "Docs | Produit" },
      { role: "button", name: "Trier | name=prix" },
    ]);
  });

  it("navigations directes d'une base Python (goto, back) ignorées", async () => {
    await geste("/", "/secure", "navigation", "goto https://s.example/secure", {
      text: "https://s.example/secure",
    });
    await geste("/secure", "/", "navigation", "back");
    expect(await findPath(t.base, "s.example", "/secure", "/", 6)).toMatchObject({ found: false, steps: [] });
    await geste("/", "/secure", "link", "Espace");
    expect(await findPath(t.base, "s.example", "/secure", "/", 6)).toMatchObject({
      found: true,
      steps: [expect.objectContaining({ action_name: "Espace", action_target: "role=link|name=Espace" })],
    });
  });
});
