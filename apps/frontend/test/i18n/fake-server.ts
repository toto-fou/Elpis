// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/fake-server.ts — fake backend for the pseudo-language tests: every contract route answers a sample built from its schema. */
import { CONTRATS_REST } from "@elpis/contracts";

/** Every sampled string carries this mark: it is data, never an interface text. */
export const DATA = "zzdata";

export interface Fill {
  items: number;
  flag: boolean;
}

interface Def {
  type: string;
  shape?: Record<string, Node>;
  element?: Node;
  options?: Node[];
  innerType?: Node;
  entries?: Record<string, string | number>;
  values?: unknown[];
  valueType?: Node;
  keyType?: Node;
  items?: Node[];
  left?: Node;
  right?: Node;
  in?: Node;
  getter?: () => Node;
  defaultValue?: unknown;
}
interface Node {
  def: Def;
}

/** A value accepted by most schemas of the contracts: full objects, `fill.items` entries per list. */
function sample(node: Node, fill: Fill, depth = 0): unknown {
  const d = node.def;
  const next = (n: Node): unknown => sample(n, fill, depth + 1);
  if (d.type === "object")
    return Object.fromEntries(Object.entries(d.shape ?? {}).map(([k, v]) => [k, next(v)]));
  if (d.type === "array") return depth > 6 ? [] : Array.from({ length: fill.items }, () => next(d.element!));
  if (d.type === "record") {
    const key = d.keyType ? String(next(d.keyType)) : DATA;
    return depth > 8 || !fill.items || key === "undefined" ? {} : { [key]: next(d.valueType!) };
  }
  if (d.type === "union") return next(d.options![0]!);
  if (d.type === "tuple") return d.items!.map(next);
  if (d.type === "intersection") return { ...(next(d.left!) as object), ...(next(d.right!) as object) };
  if (d.type === "enum") return Object.values(d.entries!)[0];
  if (d.type === "literal") return d.values![0];
  if (d.type === "lazy") return next(d.getter!());
  if (d.type === "pipe") return next(d.in!);
  if (d.innerType) return depth > 8 && d.type === "nullable" ? null : next(d.innerType);
  if (d.type === "string") return DATA;
  if (d.type === "number" || d.type === "int") return 1;
  if (d.type === "boolean") return fill.flag;
  return d.type === "null" ? null : {};
}

const routes = CONTRATS_REST.map((r) => ({
  ...r,
  pattern: new RegExp(`^${r.chemin.replace(/:\w+/g, "[^/]+").replace(/\*/g, ".*")}$`),
  params: r.chemin.split(":").length,
})).sort((a, b) => a.params - b.params);

export type Answers = Record<string, unknown>;

/** Installs a `fetch` answering every route from its schema; `answers` overrides by "METHOD /path"; `failing` answers 500 to all but the session. */
export function fakeServer(fill: Fill, answers: Answers = {}, failing = false): void {
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).split(/[?#]/)[0]!;
    const found = routes.find((r) => r.methode === method && r.pattern.test(path));
    const session = path === "/api/me-lite" || path === "/api/public-config";
    const body =
      answers[`${method} ${path}`] ?? (found?.reponse ? sample(found.reponse as unknown as Node, fill) : {});
    const status = failing && !session ? 500 : found || `${method} ${path}` in answers ? 200 : 404;
    return Promise.resolve(
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );
  }) as typeof fetch;
}
