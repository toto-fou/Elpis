// SPDX-License-Identifier: MIT
/** apps/core/test/git/provider-replies.test.ts — how the git provider adapters read the replies of the hosting services: connection test, repository listing and pull request creation, per field and per form. */
import { writeFileSync } from "node:fs";

import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { getProvider } from "../../src/git/fournisseurs";
import type { DemandePr } from "../../src/git/fournisseurs";

const ABSENT = Symbol("absent");
type Path = readonly (string | number)[];

/** Forms one field can hold; `ABSENT` removes the key. */
const FORMS: Readonly<Record<string, unknown>> = {
  absent: ABSENT,
  null: null,
  empty: "",
  text: "t",
  five: 5,
  zero: 0,
  true: true,
  false: false,
  textFalse: "false",
  list: ["a"],
  object: { a: 1 },
  emptyObject: {},
};

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** A copy of `root` with the value at `path` replaced by `form` (or removed). */
function withForm(root: unknown, path: Path, form: unknown): unknown {
  const copy = clone(root) as Record<string | number, unknown>;
  let at = copy;
  for (const k of path.slice(0, -1)) at = at[k] as Record<string | number, unknown>;
  const last = path[path.length - 1] as string | number;
  if (form === ABSENT) delete at[last];
  else at[last] = clone(form);
  return copy;
}

const ok = (body?: unknown, status = 200): Dict =>
  body === undefined ? { ok: true } : { ok: true, status, body };
const failure = (status: number, body: unknown, error: string): Dict => ({ ok: false, status, body, error });
const network: Dict = { ok: false, status: 0, error: "Network: [Errno 111] Connection refused" };

const REAL: Readonly<Record<string, unknown>> = {
  github: {
    full_name: "o/a",
    clone_url: "https://h/o/a.git",
    private: true,
    description: "d",
    updated_at: "t",
    html_url: "https://h/o/a",
  },
  gitea: {
    full_name: "o/a",
    clone_url: "https://h/o/a.git",
    private: true,
    description: "d",
    updated_at: "t",
    html_url: "https://h/o/a",
  },
  gitlab: {
    path_with_namespace: "g/a",
    http_url_to_repo: "https://h/g/a.git",
    visibility: "private",
    description: "d",
    last_activity_at: "u",
    web_url: "https://h/g/a",
  },
  "bitbucket-cloud": {
    full_name: "t/a",
    is_private: true,
    description: "d",
    updated_on: "t",
    links: {
      clone: [
        { name: "ssh", href: "git@x" },
        { name: "https", href: "https://bb/t/a.git" },
      ],
      html: { href: "https://bb/t/a" },
    },
  },
  "bitbucket-server": {
    slug: "a",
    name: "A",
    project: { key: "PROJ" },
    public: false,
    description: "d",
    links: {
      clone: [
        { name: "ssh", href: "ssh://x" },
        { name: "http", href: "http://bb/scm/a.git" },
      ],
      self: [{ href: "https://bb/projects/PROJ/repos/a" }],
    },
  },
};

/** Fields of one listed repository the adapters read, as paths into the item. */
const REPO_FIELDS: Readonly<Record<string, readonly Path[]>> = {
  github: [["full_name"], ["clone_url"], ["private"], ["description"], ["updated_at"], ["html_url"]],
  gitea: [["full_name"], ["clone_url"], ["private"], ["description"], ["updated_at"], ["html_url"]],
  gitlab: [
    ["path_with_namespace"],
    ["http_url_to_repo"],
    ["visibility"],
    ["description"],
    ["last_activity_at"],
    ["web_url"],
  ],
  "bitbucket-cloud": [
    ["full_name"],
    ["is_private"],
    ["description"],
    ["updated_on"],
    ["links"],
    ["links", "clone"],
    ["links", "clone", 1, "href"],
    ["links", "clone", 1, "name"],
    ["links", "html"],
    ["links", "html", "href"],
  ],
  "bitbucket-server": [
    ["slug"],
    ["name"],
    ["project"],
    ["project", "key"],
    ["public"],
    ["description"],
    ["links"],
    ["links", "clone"],
    ["links", "clone", 1, "href"],
    ["links", "clone", 1, "name"],
    ["links", "self"],
    ["links", "self", 0, "href"],
  ],
};

/** The list body that wraps listed items for a provider. */
function listBody(provider: string, items: unknown[]): unknown {
  return provider === "bitbucket-cloud" || provider === "bitbucket-server" ? { values: items } : items;
}

const PROVIDERS = ["github", "gitlab", "bitbucket-cloud", "bitbucket-server", "gitea"] as const;

const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x === undefined ? "<undefined>" : typeof x === "bigint" ? `${x}n` : x,
  );

/** An outcome as JSON text: `{"value": …}` or `{"threw": "Type: message"}`. */
async function outcome(f: () => Promise<unknown>, extra: () => Dict = () => ({})): Promise<string> {
  try {
    const value = await f();
    return canon({ value, ...extra() });
  } catch (e) {
    const nom = e instanceof Error ? ("type" in e && typeof e.type === "string" ? e.type : e.name) : "?";
    return canon({ threw: `${nom}: ${e instanceof Error ? e.message : String(e)}`, ...extra() });
  }
}

const api = "https://api.x/v1";

async function viaTest(provider: string, reply: Dict): Promise<string> {
  const http = (): Promise<Dict> => Promise.resolve(reply);
  return outcome(() => getProvider(provider).testConnection(http, api, "tok", "alice"));
}

async function viaList(provider: string, reply: Dict): Promise<string> {
  const http = (): Promise<Dict> => Promise.resolve(reply);
  return outcome(() => getProvider(provider).listRepos(http, api, "tok", "alice"));
}

const DEMANDE: DemandePr = {
  apiBase: api,
  token: "tok",
  username: "alice",
  owner: "o",
  repo: "r",
  head: "agent/x",
  base: "main",
  title: "T",
  body: "B",
  draft: false,
};

async function viaPr(provider: string, replies: Dict[]): Promise<string> {
  let n = 0;
  const http = (): Promise<Dict> => Promise.resolve(replies[Math.min(n++, replies.length - 1)] ?? {});
  return outcome(
    () => getProvider(provider).createPr(http, DEMANDE),
    () => ({ calls: n }),
  );
}

/** The open pull request a listing returns, and the pull request a creation returns, per provider. */
const OPEN_PR: Readonly<Record<string, unknown>> = {
  github: { html_url: "https://h/o/r/pull/1", number: 1 },
  gitlab: { web_url: "https://h/g/p/-/merge_requests/2", iid: 2 },
  gitea: { head: { ref: "agent/x" }, base: { ref: "main" }, html_url: "https://h/o/r/pulls/3", number: 3 },
  "bitbucket-cloud": {
    source: { branch: { name: "agent/x" } },
    destination: { branch: { name: "main" } },
    links: { html: { href: "https://bb/pr/4" } },
    id: 4,
  },
  "bitbucket-server": {
    fromRef: { displayId: "agent/x" },
    toRef: { displayId: "main" },
    links: { self: [{ href: "https://bbs/pr/5" }] },
    id: 5,
  },
};
const CREATED_PR: Readonly<Record<string, unknown>> = {
  github: { html_url: "https://h/o/r/pull/1", number: 1 },
  gitlab: { web_url: "https://h/g/p/-/merge_requests/2", iid: 2 },
  gitea: { html_url: "https://h/o/r/pulls/3", number: 3 },
  "bitbucket-cloud": { links: { html: { href: "https://bb/pr/4" } }, id: 4 },
  "bitbucket-server": { links: { self: [{ href: "https://bbs/pr/5" }] }, id: 5 },
};
const PR_OPEN_FIELDS: Readonly<Record<string, readonly Path[]>> = {
  github: [["html_url"], ["number"]],
  gitlab: [["web_url"], ["iid"]],
  gitea: [["head"], ["head", "ref"], ["base"], ["base", "ref"], ["html_url"], ["number"]],
  "bitbucket-cloud": [
    ["source"],
    ["source", "branch"],
    ["source", "branch", "name"],
    ["destination", "branch", "name"],
    ["links"],
    ["links", "html"],
    ["links", "html", "href"],
    ["id"],
  ],
  "bitbucket-server": [
    ["fromRef"],
    ["fromRef", "displayId"],
    ["toRef", "displayId"],
    ["links"],
    ["links", "self"],
    ["links", "self", 0, "href"],
    ["id"],
  ],
};
const PR_CREATED_FIELDS: Readonly<Record<string, readonly Path[]>> = {
  github: [["html_url"], ["number"]],
  gitlab: [["web_url"], ["iid"]],
  gitea: [["html_url"], ["number"]],
  "bitbucket-cloud": [["links"], ["links", "html"], ["links", "html", "href"], ["id"]],
  "bitbucket-server": [["links"], ["links", "self"], ["links", "self", 0, "href"], ["id"]],
};

/** Replies to the connection test, by the body they carry. */
const CONNECTION_BODIES: Readonly<Record<string, unknown>> = {
  real: { login: "octo", username: "uname", nickname: "nick" },
  onlyNickname: { nickname: "n" },
  emptyUsername: { login: "", username: "", nickname: "nick" },
  noLogin: {},
  nullLogin: { login: null, username: null, nickname: null },
  numberLogin: { login: 5, username: 5, nickname: 5 },
  listLogin: { login: ["a"], username: ["a"], nickname: ["a"] },
  list: [1, 2],
  text: "x",
  nothing: null,
  number: 5,
  rawText: { _raw: "<html>" },
  emptyObject: {},
  protoKeys: JSON.parse('{"__proto__":{"login":"p"},"constructor":{"login":"c"}}') as unknown,
};
const CONNECTION_ENVELOPES: Readonly<Record<string, Dict>> = {
  unauthorized: failure(401, "x", "HTTP 401: Unauthorized"),
  network,
  empty: {},
  okOnly: { ok: true },
  okOne: { ok: 1, status: 200, body: { login: "a" } },
  okTextFalse: { ok: "false", status: 200, body: { login: "a" } },
  okNull: { ok: null, status: 200, body: { login: "a" } },
  okAbsent: { status: 200, body: { login: "a" } },
  errorNumber: { ok: false, status: 500, body: "x", error: 5 },
  errorNull: { ok: false, status: 500, error: null },
  statusText: { ok: false, status: "401", error: "e" },
  statusNull: { ok: false, status: null, error: "e" },
  statusBigint: { ok: false, status: 10n, error: "e" },
};

/** The create reply envelopes (second call), with a body the adapters read nothing from. */
const CREATE_ENVELOPES: Readonly<Record<string, Dict>> = {
  unprocessable: failure(422, '{"message":"Validation Failed"}', "HTTP 422: Unprocessable Entity"),
  notFound: failure(404, "", "HTTP 404: Not Found"),
  notFoundText: failure(404, "nf", "HTTP 404: Not Found"),
  network,
  empty: {},
  okListBody: ok([1, { a: null }], 200),
  okTextBody: ok("text", 200),
  okNullBody: ok(null, 200),
  okNoBody: { ok: true },
  okRaw: ok({ _raw: "<html>" }, 200),
  okOneEmptyObject: ok({}, 201),
  okLinksNull: ok({ links: null }, 201),
  okFlag: { ok: 1, status: 201, body: { html_url: "u", number: 1 } },
  failedObjectBody: failure(500, { message: "x" }, "HTTP 500: x"),
  failedNoError: { ok: false, status: 500, body: "x" },
  failedStatusText: { ok: false, status: "500", body: "x", error: "e" },
};

/** Listing replies other than a list of items. */
const LIST_ENVELOPES: Readonly<Record<string, Dict>> = {
  unauthorized: failure(401, "x", "HTTP 401: Unauthorized"),
  network,
  empty: {},
  okOnly: { ok: true },
  okFlag: { ok: 1, status: 200, body: [] },
  okTextFalse: { ok: "false", status: 200, body: [] },
  bodyObject: ok({}, 200),
  bodyText: ok("text", 200),
  bodyNull: ok(null, 200),
  bodyNumber: ok(5, 200),
  bodyRaw: ok({ _raw: "<html>" }, 200),
  bodyEmptyList: ok([], 200),
  valuesAbsent: ok({}, 200),
  valuesNull: ok({ values: null }, 200),
  valuesEmpty: ok({ values: [] }, 200),
  valuesText: ok({ values: "ab" }, 200),
  valuesObject: ok({ values: { "0": "x" } }, 200),
  valuesNumber: ok({ values: 5 }, 200),
  valuesFalse: ok({ values: false }, 200),
};

/** Item forms inside a listing. */
const ITEM_FORMS: Readonly<Record<string, unknown>> = {
  text: "texte",
  number: 5,
  null: null,
  list: [],
  emptyObject: {},
};

interface Case {
  readonly run: () => Promise<string>;
  /** The case this one is compared with in the table (its outcome is stored as the difference). */
  readonly against?: string;
}

/** Every case, by `<group>=<form>` (the table stores one row per group). */
function cases(): Map<string, Case> {
  const out = new Map<string, Case>();
  const put = (group: string, form: string, run: () => Promise<string>, against?: string): void => {
    out.set(`${group}=${form}`, against === undefined ? { run } : { run, against: `${against}` });
  };
  for (const p of PROVIDERS) {
    for (const [name, body] of Object.entries(CONNECTION_BODIES))
      put(`${p} conn body`, name, () => viaTest(p, ok(clone(body))));
    for (const [name, reply] of Object.entries(CONNECTION_ENVELOPES))
      put(`${p} conn reply`, name, () => viaTest(p, reply));
    for (const [name, reply] of Object.entries(LIST_ENVELOPES))
      put(`${p} list reply`, name, () => viaList(p, reply));
    const real = REAL[p];
    const realList = `${p} list case=real`;
    put(`${p} list case`, "real", () => viaList(p, ok(listBody(p, [clone(real)]))));
    put(
      `${p} list case`,
      "twoItems",
      () => viaList(p, ok(listBody(p, [clone(real), clone(real)]))),
      realList,
    );
    for (const [name, item] of Object.entries(ITEM_FORMS))
      put(`${p} list item`, name, () => viaList(p, ok(listBody(p, [clone(real), item]))), realList);
    for (const path of REPO_FIELDS[p] ?? [])
      for (const [form, value] of Object.entries(FORMS))
        put(
          `${p} list ${path.join(".")}`,
          form,
          () => viaList(p, ok(listBody(p, [withForm(real, path, value)]))),
          realList,
        );
    const open = OPEN_PR[p];
    const created = CREATED_PR[p];
    const noOpen = listBody(p, []);
    const openList = (item: unknown): unknown => listBody(p, [item]);
    const reply = (): Dict => ok(clone(created), 201);
    const realOpen = `${p} pr open case=real`;
    const realCreated = `${p} pr created case=real`;
    put(`${p} pr open case`, "real", () => viaPr(p, [ok(openList(clone(open)))]));
    put(`${p} pr created case`, "real", () => viaPr(p, [ok(noOpen), reply()]));
    put(
      `${p} pr open case`,
      "noMatchBranch",
      () => viaPr(p, [ok(openList(withForm(open, PR_OPEN_FIELDS[p]?.[2] ?? ["x"], "other"))), reply()]),
      realOpen,
    );
    put(
      `${p} pr open case`,
      "twoItems",
      () =>
        viaPr(p, [
          ok(listBody(p, [withForm(open, PR_OPEN_FIELDS[p]?.[0] ?? ["x"], "z"), clone(open)])),
          reply(),
        ]),
      realOpen,
    );
    for (const [name, item] of Object.entries(ITEM_FORMS))
      put(`${p} pr open item`, name, () => viaPr(p, [ok(openList(item)), reply()]), realOpen);
    for (const [name, r] of Object.entries(LIST_ENVELOPES))
      put(`${p} pr list reply`, name, () => viaPr(p, [r, reply()]), realOpen);
    for (const [name, r] of Object.entries(CREATE_ENVELOPES))
      put(`${p} pr create reply`, name, () => viaPr(p, [ok(noOpen), r]), realCreated);
    for (const path of PR_OPEN_FIELDS[p] ?? [])
      for (const [form, value] of Object.entries(FORMS))
        put(
          `${p} pr open ${path.join(".")}`,
          form,
          () => viaPr(p, [ok(openList(withForm(open, path, value))), reply()]),
          realOpen,
        );
    for (const path of PR_CREATED_FIELDS[p] ?? [])
      for (const [form, value] of Object.entries(FORMS))
        put(
          `${p} pr created ${path.join(".")}`,
          form,
          () => viaPr(p, [ok(noOpen), ok(withForm(created, path, value), 201)]),
          realCreated,
        );
  }
  return out;
}

/** The leaves where `b` differs from `a`, by path (`null` when equal). */
function difference(a: unknown, b: unknown, path = ""): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) diff[`${path}.length`] = b.length;
    for (let i = 0; i < Math.min(a.length, b.length); i++)
      Object.assign(diff, difference(a[i], b[i], `${path}.${i}`));
  } else if (
    typeof a === "object" &&
    a !== null &&
    typeof b === "object" &&
    b !== null &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)]))
      Object.assign(diff, difference(ra[k], rb[k], `${path}.${k}`));
  } else if (JSON.stringify(a) !== JSON.stringify(b)) diff[path || "."] = b === undefined ? "<missing>" : b;
  return diff;
}

/** `same` when equal to the reference outcome, else only what differs; with no reference, the outcome itself. */
function stored(outcomeText: string, referenceText: string | undefined): string {
  if (referenceText === undefined) return outcomeText;
  if (outcomeText === referenceText) return "same";
  const d = difference(JSON.parse(referenceText), JSON.parse(outcomeText));
  return JSON.stringify(d);
}

/** Row per group: `[group, [[outcome, forms…], …]]`. */
type Table = readonly (readonly [string, readonly (readonly [string, string])[]])[];

async function record(): Promise<Table> {
  const all = cases();
  const raw = new Map<string, string>();
  for (const [id, c] of all) raw.set(id, await c.run());
  const groups = new Map<string, Map<string, string[]>>();
  for (const [id, c] of all) {
    const at = id.lastIndexOf("=");
    const group = id.slice(0, at);
    const form = id.slice(at + 1);
    const text = stored(raw.get(id) as string, c.against === undefined ? undefined : raw.get(c.against));
    const byOutcome = groups.get(group) ?? new Map<string, string[]>();
    groups.set(group, byOutcome);
    byOutcome.set(text, [...(byOutcome.get(text) ?? []), form]);
  }
  return [...groups].map(([g, m]) => [g, [...m].map(([o, forms]) => [o, forms.join(",")] as const)] as const);
}

const TABLE_FILE = process.env["RECORD_PROVIDER_REPLIES"];

describe("provider replies: form → outcome", () => {
  it("every form reads as recorded", async () => {
    const table = await record();
    if (TABLE_FILE !== undefined) {
      writeFileSync(TABLE_FILE, JSON.stringify(table));
      return;
    }
    expect(table).toEqual(TABLE);
  });
});

/* prettier-ignore */
const TABLE: Table = [
  ["github conn body",[["{\"value\":{\"ok\":true,\"login\":\"octo\"}}","real"],["{\"value\":{\"ok\":true,\"login\":null}}","onlyNickname,noLogin,nullLogin,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"],["{\"value\":{\"ok\":true,\"login\":5}}","numberLogin"],["{\"value\":{\"ok\":true,\"login\":[\"a\"]}}","listLogin"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","list,text,nothing,number"]]],
  ["github conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"login\":\"a\"}}","okOne,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":5,\"status\":500}}","errorNumber"],["{\"value\":{\"ok\":false,\"error\":null,\"status\":500}}","errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"401\"}}","statusText"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"10n\"}}","statusBigint"]]],
  ["github list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"repos\":[]}}","okFlag,okTextFalse,bodyEmptyList"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["github list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"o/a\",\"clone_url\":\"https://h/o/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://h/o/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["github list item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["same","emptyObject"]]],
  ["github list full_name",[["{\".value.repos.0.full_name\":null}","absent,null"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":5}","five"],["{\".value.repos.0.full_name\":0}","zero"],["{\".value.repos.0.full_name\":true}","true"],["{\".value.repos.0.full_name\":false}","false"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"],["{\".value.repos.0.full_name\":[\"a\"]}","list"],["{\".value.repos.0.full_name\":{\"a\":1}}","object"],["{\".value.repos.0.full_name\":{}}","emptyObject"]]],
  ["github list clone_url",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.clone_url\":\"t\"}","text"],["{\".value.repos.0.clone_url\":5}","five"],["{\".value.repos.0.clone_url\":true}","true"],["{\".value.repos.0.clone_url\":\"false\"}","textFalse"],["{\".value.repos.0.clone_url\":[\"a\"]}","list"],["{\".value.repos.0.clone_url\":{\"a\":1}}","object"]]],
  ["github list private",[["{\".value.repos.0.private\":false}","absent,null,empty,zero,false,emptyObject"],["same","text,five,true,textFalse,list,object"]]],
  ["github list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":5}","five"],["{\".value.repos.0.description\":true}","true"],["{\".value.repos.0.description\":\"false\"}","textFalse"],["{\".value.repos.0.description\":[\"a\"]}","list"],["{\".value.repos.0.description\":{\"a\":1}}","object"]]],
  ["github list updated_at",[["{\".value.repos.0.updated_at\":null}","absent,null"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":5}","five"],["{\".value.repos.0.updated_at\":0}","zero"],["{\".value.repos.0.updated_at\":true}","true"],["{\".value.repos.0.updated_at\":false}","false"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"],["{\".value.repos.0.updated_at\":[\"a\"]}","list"],["{\".value.repos.0.updated_at\":{\"a\":1}}","object"],["{\".value.repos.0.updated_at\":{}}","emptyObject"]]],
  ["github list html_url",[["{\".value.repos.0.web_url\":null}","absent,null"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":5}","five"],["{\".value.repos.0.web_url\":0}","zero"],["{\".value.repos.0.web_url\":true}","true"],["{\".value.repos.0.web_url\":false}","false"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"],["{\".value.repos.0.web_url\":[\"a\"]}","list"],["{\".value.repos.0.web_url\":{\"a\":1}}","object"],["{\".value.repos.0.web_url\":{}}","emptyObject"]]],
  ["github pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pull/1\",\"pr_number\":1,\"already_open\":true},\"calls\":1}","real"],["same","noMatchBranch"],["{\".value.pr_url\":\"z\"}","twoItems"]]],
  ["github pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pull/1\",\"pr_number\":1},\"calls\":2}","real"]]],
  ["github pr open item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["{\".value.pr_url\":null,\".value.pr_number\":null}","emptyObject"]]],
  ["github pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["github pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"HTTP 422: Unprocessable Entity\",\".value.status\":422,\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"Network: [Errno 111] Connection refused\",\".value.status\":0,\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"unknown\",\".value.status\":null,\".value.body\":\"\"}","empty,okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":[1,{\"a\":null}]}","okListBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":null}","okNullBody"],["{\".value.pr_url\":null,\".value.pr_number\":null}","okRaw,okOneEmptyObject,okLinksNull"],["{\".value.pr_url\":\"u\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.body\":{\"message\":\"x\"}}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"unknown\",\".value.status\":500,\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"github_api_error\",\".value.error\":\"e\",\".value.status\":\"500\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["github pr open html_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["github pr open number",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["github pr created html_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["github pr created number",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["gitlab conn body",[["{\"value\":{\"ok\":true,\"login\":\"uname\"}}","real"],["{\"value\":{\"ok\":true,\"login\":null}}","onlyNickname,noLogin,nullLogin,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"],["{\"value\":{\"ok\":true,\"login\":5}}","numberLogin"],["{\"value\":{\"ok\":true,\"login\":[\"a\"]}}","listLogin"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","list,text,nothing,number"]]],
  ["gitlab conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"login\":null}}","okOne,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":5,\"status\":500}}","errorNumber"],["{\"value\":{\"ok\":false,\"error\":null,\"status\":500}}","errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"401\"}}","statusText"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"10n\"}}","statusBigint"]]],
  ["gitlab list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"repos\":[]}}","okFlag,okTextFalse,bodyEmptyList"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitlab list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"g/a\",\"clone_url\":\"https://h/g/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"u\",\"web_url\":\"https://h/g/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["gitlab list item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["same","emptyObject"]]],
  ["gitlab list path_with_namespace",[["{\".value.repos.0.full_name\":null}","absent,null"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":5}","five"],["{\".value.repos.0.full_name\":0}","zero"],["{\".value.repos.0.full_name\":true}","true"],["{\".value.repos.0.full_name\":false}","false"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"],["{\".value.repos.0.full_name\":[\"a\"]}","list"],["{\".value.repos.0.full_name\":{\"a\":1}}","object"],["{\".value.repos.0.full_name\":{}}","emptyObject"]]],
  ["gitlab list http_url_to_repo",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.clone_url\":\"t\"}","text"],["{\".value.repos.0.clone_url\":5}","five"],["{\".value.repos.0.clone_url\":true}","true"],["{\".value.repos.0.clone_url\":\"false\"}","textFalse"],["{\".value.repos.0.clone_url\":[\"a\"]}","list"],["{\".value.repos.0.clone_url\":{\"a\":1}}","object"]]],
  ["gitlab list visibility",[["same","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitlab list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":5}","five"],["{\".value.repos.0.description\":true}","true"],["{\".value.repos.0.description\":\"false\"}","textFalse"],["{\".value.repos.0.description\":[\"a\"]}","list"],["{\".value.repos.0.description\":{\"a\":1}}","object"]]],
  ["gitlab list last_activity_at",[["{\".value.repos.0.updated_at\":null}","absent,null"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["{\".value.repos.0.updated_at\":\"t\"}","text"],["{\".value.repos.0.updated_at\":5}","five"],["{\".value.repos.0.updated_at\":0}","zero"],["{\".value.repos.0.updated_at\":true}","true"],["{\".value.repos.0.updated_at\":false}","false"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"],["{\".value.repos.0.updated_at\":[\"a\"]}","list"],["{\".value.repos.0.updated_at\":{\"a\":1}}","object"],["{\".value.repos.0.updated_at\":{}}","emptyObject"]]],
  ["gitlab list web_url",[["{\".value.repos.0.web_url\":null}","absent,null"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":5}","five"],["{\".value.repos.0.web_url\":0}","zero"],["{\".value.repos.0.web_url\":true}","true"],["{\".value.repos.0.web_url\":false}","false"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"],["{\".value.repos.0.web_url\":[\"a\"]}","list"],["{\".value.repos.0.web_url\":{\"a\":1}}","object"],["{\".value.repos.0.web_url\":{}}","emptyObject"]]],
  ["gitlab pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/g/p/-/merge_requests/2\",\"pr_number\":2,\"already_open\":true},\"calls\":1}","real"],["same","noMatchBranch"],["{\".value.pr_url\":\"z\"}","twoItems"]]],
  ["gitlab pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/g/p/-/merge_requests/2\",\"pr_number\":2},\"calls\":2}","real"]]],
  ["gitlab pr open item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["{\".value.pr_url\":null,\".value.pr_number\":null}","emptyObject"]]],
  ["gitlab pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitlab pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"HTTP 422: Unprocessable Entity\",\".value.status\":422,\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"Network: [Errno 111] Connection refused\",\".value.status\":0,\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"unknown\",\".value.status\":null,\".value.body\":\"\"}","empty,okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":[1,{\"a\":null}]}","okListBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":null}","okNullBody"],["{\".value.pr_url\":null,\".value.pr_number\":null}","okRaw,okOneEmptyObject,okLinksNull,okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.body\":{\"message\":\"x\"}}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"unknown\",\".value.status\":500,\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitlab_api_error\",\".value.error\":\"e\",\".value.status\":\"500\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["gitlab pr open web_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["gitlab pr open iid",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["gitlab pr created web_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["gitlab pr created iid",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["bitbucket-cloud conn body",[["{\"value\":{\"ok\":true,\"login\":\"uname\"}}","real"],["{\"value\":{\"ok\":true,\"login\":\"n\"}}","onlyNickname"],["{\"value\":{\"ok\":true,\"login\":\"nick\"}}","emptyUsername"],["{\"value\":{\"ok\":true,\"login\":null}}","noLogin,nullLogin,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":5}}","numberLogin"],["{\"value\":{\"ok\":true,\"login\":[\"a\"]}}","listLogin"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","list,text,nothing,number"]]],
  ["bitbucket-cloud conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"login\":null}}","okOne,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":5,\"status\":500}}","errorNumber"],["{\"value\":{\"ok\":false,\"error\":null,\"status\":500}}","errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"401\"}}","statusText"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"10n\"}}","statusBigint"]]],
  ["bitbucket-cloud list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty,okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse,bodyText,bodyNull,bodyNumber,bodyEmptyList"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyObject,bodyRaw,valuesAbsent,valuesNull,valuesEmpty,valuesFalse"],["{\"threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","valuesText,valuesObject"],["{\"threw\":\"TypeError: 'int' object is not iterable\"}","valuesNumber"]]],
  ["bitbucket-cloud list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"t/a\",\"clone_url\":\"https://bb/t/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://bb/t/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["bitbucket-cloud list item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["same","emptyObject"]]],
  ["bitbucket-cloud list full_name",[["{\".value.repos.0.full_name\":null}","absent,null"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":5}","five"],["{\".value.repos.0.full_name\":0}","zero"],["{\".value.repos.0.full_name\":true}","true"],["{\".value.repos.0.full_name\":false}","false"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"],["{\".value.repos.0.full_name\":[\"a\"]}","list"],["{\".value.repos.0.full_name\":{\"a\":1}}","object"],["{\".value.repos.0.full_name\":{}}","emptyObject"]]],
  ["bitbucket-cloud list is_private",[["{\".value.repos.0.private\":false}","absent,null,empty,zero,false,emptyObject"],["same","text,five,true,textFalse,list,object"]]],
  ["bitbucket-cloud list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":5}","five"],["{\".value.repos.0.description\":true}","true"],["{\".value.repos.0.description\":\"false\"}","textFalse"],["{\".value.repos.0.description\":[\"a\"]}","list"],["{\".value.repos.0.description\":{\"a\":1}}","object"]]],
  ["bitbucket-cloud list updated_on",[["{\".value.repos.0.updated_at\":null}","absent,null"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":5}","five"],["{\".value.repos.0.updated_at\":0}","zero"],["{\".value.repos.0.updated_at\":true}","true"],["{\".value.repos.0.updated_at\":false}","false"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"],["{\".value.repos.0.updated_at\":[\"a\"]}","list"],["{\".value.repos.0.updated_at\":{\"a\":1}}","object"],["{\".value.repos.0.updated_at\":{}}","emptyObject"]]],
  ["bitbucket-cloud list links",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud list links.clone",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse,list,object"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not iterable\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'bool' object is not iterable\"}","true"]]],
  ["bitbucket-cloud list links.clone.1.href",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.clone_url\":\"t\"}","text"],["{\".value.repos.0.clone_url\":5}","five"],["{\".value.repos.0.clone_url\":true}","true"],["{\".value.repos.0.clone_url\":\"false\"}","textFalse"],["{\".value.repos.0.clone_url\":[\"a\"]}","list"],["{\".value.repos.0.clone_url\":{\"a\":1}}","object"]]],
  ["bitbucket-cloud list links.clone.1.name",[["{\".value.repos.length\":0}","absent,null,empty,text,zero,false,textFalse,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'lower'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'lower'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'lower'\"}","list"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'dict' object has no attribute 'lower'\"}","object"]]],
  ["bitbucket-cloud list links.html",[["{\".value.repos.0.web_url\":null}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud list links.html.href",[["{\".value.repos.0.web_url\":null}","absent,null"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":5}","five"],["{\".value.repos.0.web_url\":0}","zero"],["{\".value.repos.0.web_url\":true}","true"],["{\".value.repos.0.web_url\":false}","false"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"],["{\".value.repos.0.web_url\":[\"a\"]}","list"],["{\".value.repos.0.web_url\":{\"a\":1}}","object"],["{\".value.repos.0.web_url\":{}}","emptyObject"]]],
  ["bitbucket-cloud pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bb/pr/4\",\"pr_number\":4,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","twoItems"]]],
  ["bitbucket-cloud pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bb/pr/4\",\"pr_number\":4},\"calls\":2}","real"]]],
  ["bitbucket-cloud pr open item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","emptyObject"]]],
  ["bitbucket-cloud pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","valuesText,valuesObject"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not iterable\"}","valuesNumber"]]],
  ["bitbucket-cloud pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"HTTP 422: Unprocessable Entity\",\".value.status\":422,\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"Network: [Errno 111] Connection refused\",\".value.status\":0,\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"unknown\",\".value.status\":null,\".value.body\":\"\"}","empty,okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":[1,{\"a\":null}]}","okListBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":null}","okNullBody"],["{\".value.pr_url\":null,\".value.pr_number\":null}","okRaw,okOneEmptyObject,okLinksNull,okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.body\":{\"message\":\"x\"}}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"unknown\",\".value.status\":500,\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_api_error\",\".value.error\":\"e\",\".value.status\":\"500\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["bitbucket-cloud pr open source",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr open source.branch",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","empty,text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five,zero"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true,false"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr open source.branch.name",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open destination.branch.name",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open links",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr open links.html",[["{\".value.pr_url\":null}","absent,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","empty,text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five,zero"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true,false"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr open links.html.href",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["bitbucket-cloud pr open id",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["bitbucket-cloud pr created links",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr created links.html",[["{\".value.pr_url\":null}","absent,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","empty,text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five,zero"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true,false"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-cloud pr created links.html.href",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["bitbucket-cloud pr created id",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["bitbucket-server conn body",[["{\"value\":{\"ok\":true,\"login\":\"alice\"}}","real,onlyNickname,emptyUsername,noLogin,nullLogin,numberLogin,listLogin,list,text,nothing,number,rawText,emptyObject,protoKeys"]]],
  ["bitbucket-server conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":true,\"login\":\"alice\"}}","okOnly,okOne,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":5,\"status\":500}}","errorNumber"],["{\"value\":{\"ok\":false,\"error\":null,\"status\":500}}","errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"401\"}}","statusText"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"10n\"}}","statusBigint"]]],
  ["bitbucket-server list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty,okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse,bodyText,bodyNull,bodyNumber,bodyEmptyList"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyObject,bodyRaw,valuesAbsent,valuesNull,valuesEmpty,valuesFalse"],["{\"threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","valuesText,valuesObject"],["{\"threw\":\"TypeError: 'int' object is not iterable\"}","valuesNumber"]]],
  ["bitbucket-server list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"PROJ/a\",\"clone_url\":\"http://bb/scm/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":null,\"web_url\":\"https://bb/projects/PROJ/repos/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["bitbucket-server list item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["same","emptyObject"]]],
  ["bitbucket-server list slug",[["{\".value.repos.0.full_name\":\"PROJ/A\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.full_name\":\"PROJ/t\"}","text"],["{\".value.repos.0.full_name\":\"PROJ/5\"}","five"],["{\".value.repos.0.full_name\":\"PROJ/True\"}","true"],["{\".value.repos.0.full_name\":\"PROJ/false\"}","textFalse"],["{\".value.repos.0.full_name\":\"PROJ/['a']\"}","list"],["{\".value.repos.0.full_name\":\"PROJ/{'a': 1}\"}","object"]]],
  ["bitbucket-server list name",[["same","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list project",[["{\".value.repos.0.full_name\":\"a\"}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-server list project.key",[["{\".value.repos.0.full_name\":\"a\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.full_name\":\"t/a\"}","text"],["{\".value.repos.0.full_name\":\"5/a\"}","five"],["{\".value.repos.0.full_name\":\"True/a\"}","true"],["{\".value.repos.0.full_name\":\"false/a\"}","textFalse"],["{\".value.repos.0.full_name\":\"['a']/a\"}","list"],["{\".value.repos.0.full_name\":\"{'a': 1}/a\"}","object"]]],
  ["bitbucket-server list public",[["same","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.private\":false}","text,five,true,textFalse,list,object"]]],
  ["bitbucket-server list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":5}","five"],["{\".value.repos.0.description\":true}","true"],["{\".value.repos.0.description\":\"false\"}","textFalse"],["{\".value.repos.0.description\":[\"a\"]}","list"],["{\".value.repos.0.description\":{\"a\":1}}","object"]]],
  ["bitbucket-server list links",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-server list links.clone",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse,list,object"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not iterable\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'bool' object is not iterable\"}","true"]]],
  ["bitbucket-server list links.clone.1.href",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.clone_url\":\"t\"}","text"],["{\".value.repos.0.clone_url\":5}","five"],["{\".value.repos.0.clone_url\":true}","true"],["{\".value.repos.0.clone_url\":\"false\"}","textFalse"],["{\".value.repos.0.clone_url\":[\"a\"]}","list"],["{\".value.repos.0.clone_url\":{\"a\":1}}","object"]]],
  ["bitbucket-server list links.clone.1.name",[["{\".value.repos.length\":0}","absent,null,empty,text,zero,false,textFalse,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'lower'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'lower'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'lower'\"}","list"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'dict' object has no attribute 'lower'\"}","object"]]],
  ["bitbucket-server list links.self",[["{\".value.repos.0.web_url\":null}","absent,null,empty,zero,false,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse,list"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not subscriptable\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'bool' object is not subscriptable\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"KeyError: 0\"}","object"]]],
  ["bitbucket-server list links.self.0.href",[["{\".value.repos.0.web_url\":null}","absent,null"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":5}","five"],["{\".value.repos.0.web_url\":0}","zero"],["{\".value.repos.0.web_url\":true}","true"],["{\".value.repos.0.web_url\":false}","false"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"],["{\".value.repos.0.web_url\":[\"a\"]}","list"],["{\".value.repos.0.web_url\":{\"a\":1}}","object"],["{\".value.repos.0.web_url\":{}}","emptyObject"]]],
  ["bitbucket-server pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bbs/pr/5\",\"pr_number\":5,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","twoItems"]]],
  ["bitbucket-server pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bbs/pr/5\",\"pr_number\":5},\"calls\":2}","real"]]],
  ["bitbucket-server pr open item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","emptyObject"]]],
  ["bitbucket-server pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","valuesText,valuesObject"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not iterable\"}","valuesNumber"]]],
  ["bitbucket-server pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"HTTP 422: Unprocessable Entity\",\".value.status\":422,\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"Network: [Errno 111] Connection refused\",\".value.status\":0,\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"unknown\",\".value.status\":null,\".value.body\":\"\"}","empty,okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":[1,{\"a\":null}]}","okListBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":null}","okNullBody"],["{\".value.pr_url\":null,\".value.pr_number\":null}","okRaw,okOneEmptyObject,okLinksNull,okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.body\":{\"message\":\"x\"}}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"unknown\",\".value.status\":500,\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"bitbucket_server_api_error\",\".value.error\":\"e\",\".value.status\":\"500\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["bitbucket-server pr open fromRef",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-server pr open fromRef.displayId",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open toRef.displayId",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open links",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-server pr open links.self",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse,list"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not subscriptable\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'bool' object is not subscriptable\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"KeyError: 0\"}","object"]]],
  ["bitbucket-server pr open links.self.0.href",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["bitbucket-server pr open id",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["same","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["bitbucket-server pr created links",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["bitbucket-server pr created links.self",[["{\".value.pr_url\":null}","absent,null,empty,zero,false,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse,list"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'int' object is not subscriptable\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"TypeError: 'bool' object is not subscriptable\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"KeyError: 0\"}","object"]]],
  ["bitbucket-server pr created links.self.0.href",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["bitbucket-server pr created id",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["same","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["gitea conn body",[["{\"value\":{\"ok\":true,\"login\":\"octo\"}}","real"],["{\"value\":{\"ok\":true,\"login\":null}}","onlyNickname,noLogin,nullLogin,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"],["{\"value\":{\"ok\":true,\"login\":5}}","numberLogin"],["{\"value\":{\"ok\":true,\"login\":[\"a\"]}}","listLogin"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","list,text,nothing,number"]]],
  ["gitea conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"login\":\"a\"}}","okOne,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":5,\"status\":500}}","errorNumber"],["{\"value\":{\"ok\":false,\"error\":null,\"status\":500}}","errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"401\"}}","statusText"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":\"10n\"}}","statusBigint"]]],
  ["gitea list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: [Errno 111] Connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty,okOnly"],["{\"value\":{\"ok\":true,\"repos\":[]}}","okFlag,okTextFalse,bodyEmptyList"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitea list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"o/a\",\"clone_url\":\"https://h/o/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://h/o/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["gitea list item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["same","emptyObject"]]],
  ["gitea list full_name",[["{\".value.repos.0.full_name\":null}","absent,null"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":5}","five"],["{\".value.repos.0.full_name\":0}","zero"],["{\".value.repos.0.full_name\":true}","true"],["{\".value.repos.0.full_name\":false}","false"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"],["{\".value.repos.0.full_name\":[\"a\"]}","list"],["{\".value.repos.0.full_name\":{\"a\":1}}","object"],["{\".value.repos.0.full_name\":{}}","emptyObject"]]],
  ["gitea list clone_url",[["{\".value.repos.length\":0}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.clone_url\":\"t\"}","text"],["{\".value.repos.0.clone_url\":5}","five"],["{\".value.repos.0.clone_url\":true}","true"],["{\".value.repos.0.clone_url\":\"false\"}","textFalse"],["{\".value.repos.0.clone_url\":[\"a\"]}","list"],["{\".value.repos.0.clone_url\":{\"a\":1}}","object"]]],
  ["gitea list private",[["{\".value.repos.0.private\":false}","absent,null,empty,zero,false,emptyObject"],["same","text,five,true,textFalse,list,object"]]],
  ["gitea list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,zero,false,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":5}","five"],["{\".value.repos.0.description\":true}","true"],["{\".value.repos.0.description\":\"false\"}","textFalse"],["{\".value.repos.0.description\":[\"a\"]}","list"],["{\".value.repos.0.description\":{\"a\":1}}","object"]]],
  ["gitea list updated_at",[["{\".value.repos.0.updated_at\":null}","absent,null"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":5}","five"],["{\".value.repos.0.updated_at\":0}","zero"],["{\".value.repos.0.updated_at\":true}","true"],["{\".value.repos.0.updated_at\":false}","false"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"],["{\".value.repos.0.updated_at\":[\"a\"]}","list"],["{\".value.repos.0.updated_at\":{\"a\":1}}","object"],["{\".value.repos.0.updated_at\":{}}","emptyObject"]]],
  ["gitea list html_url",[["{\".value.repos.0.web_url\":null}","absent,null"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":5}","five"],["{\".value.repos.0.web_url\":0}","zero"],["{\".value.repos.0.web_url\":true}","true"],["{\".value.repos.0.web_url\":false}","false"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"],["{\".value.repos.0.web_url\":[\"a\"]}","list"],["{\".value.repos.0.web_url\":{\"a\":1}}","object"],["{\".value.repos.0.web_url\":{}}","emptyObject"]]],
  ["gitea pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pulls/3\",\"pr_number\":3,\"already_open\":true},\"calls\":1}","real"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","noMatchBranch,twoItems"]]],
  ["gitea pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pulls/3\",\"pr_number\":3},\"calls\":2}","real"]]],
  ["gitea pr open item",[["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","number"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'NoneType' object has no attribute 'get'\"}","null"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","emptyObject"]]],
  ["gitea pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitea pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"HTTP 422: Unprocessable Entity\",\".value.status\":422,\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"pull_requests_disabled\",\".value.error\":\"Pull Requests are DISABLED on this Gitea repository. Enable them: repository → Settings → \\\"Units\\\" tab (or Advanced) → check \\\"Pull Requests\\\", then retry.\",\".value.status\":404}","notFound,notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"Network: [Errno 111] Connection refused\",\".value.status\":0,\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"unknown\",\".value.status\":null,\".value.body\":\"\"}","empty,okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":[1,{\"a\":null}]}","okListBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"unknown\",\".value.status\":200,\".value.body\":null}","okNullBody"],["{\".value.pr_url\":null,\".value.pr_number\":null}","okRaw,okOneEmptyObject,okLinksNull"],["{\".value.pr_url\":\"u\",\".value.pr_number\":1}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.body\":{\"message\":\"x\"}}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"unknown\",\".value.status\":500,\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.error_code\":\"gitea_api_error\",\".value.error\":\"e\",\".value.status\":\"500\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["gitea pr open head",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["gitea pr open head.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open base",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,zero,false,object,emptyObject"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'str' object has no attribute 'get'\"}","text,textFalse"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'int' object has no attribute 'get'\"}","five"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'bool' object has no attribute 'get'\"}","true"],["{\".value\":\"<missing>\",\".threw\":\"AttributeError: 'list' object has no attribute 'get'\"}","list"]]],
  ["gitea pr open base.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open html_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["gitea pr open number",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
  ["gitea pr created html_url",[["{\".value.pr_url\":null}","absent,null"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":5}","five"],["{\".value.pr_url\":0}","zero"],["{\".value.pr_url\":true}","true"],["{\".value.pr_url\":false}","false"],["{\".value.pr_url\":\"false\"}","textFalse"],["{\".value.pr_url\":[\"a\"]}","list"],["{\".value.pr_url\":{\"a\":1}}","object"],["{\".value.pr_url\":{}}","emptyObject"]]],
  ["gitea pr created number",[["{\".value.pr_number\":null}","absent,null"],["{\".value.pr_number\":\"\"}","empty"],["{\".value.pr_number\":\"t\"}","text"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"],["{\".value.pr_number\":true}","true"],["{\".value.pr_number\":false}","false"],["{\".value.pr_number\":\"false\"}","textFalse"],["{\".value.pr_number\":[\"a\"]}","list"],["{\".value.pr_number\":{\"a\":1}}","object"],["{\".value.pr_number\":{}}","emptyObject"]]],
];
