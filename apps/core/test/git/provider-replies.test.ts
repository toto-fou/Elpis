// SPDX-License-Identifier: MIT
/** apps/core/test/git/provider-replies.test.ts — how the git provider adapters read the replies of the hosting services: connection test, repository listing and pull request creation, per field and per form. */
import { writeFileSync } from "node:fs";

import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { getProvider } from "../../src/git/providers";
import type { PrRequest } from "../../src/git/providers";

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
const network: Dict = { ok: false, status: 0, error: "Network: connection refused" };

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

const ACCOUNT = { apiBase: "https://api.x/v1", token: "tok", username: "alice" };

async function viaTest(provider: string, reply: Dict): Promise<string> {
  const http = (): Promise<Dict> => Promise.resolve(reply);
  return outcome(() => getProvider(provider).testConnection(http, ACCOUNT, ""));
}

async function viaList(provider: string, reply: Dict): Promise<string> {
  const http = (): Promise<Dict> => Promise.resolve(reply);
  return outcome(() =>
    getProvider(provider).listRepos(http, ACCOUNT, provider === "bitbucket-cloud" ? "t" : ""),
  );
}

const DEMANDE: PrRequest = {
  ...ACCOUNT,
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
  github: { head: { ref: "agent/x" }, base: { ref: "main" }, html_url: "https://h/o/r/pull/1", number: 1 },
  gitlab: {
    source_branch: "agent/x",
    target_branch: "main",
    web_url: "https://h/g/p/-/merge_requests/2",
    iid: 2,
  },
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
  github: [["head"], ["head", "ref"], ["base"], ["base", "ref"], ["html_url"], ["number"]],
  gitlab: [["source_branch"], ["web_url"], ["target_branch"], ["iid"]],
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
  ["github conn body",[["{\"value\":{\"ok\":true,\"login\":\"octo\"}}","real"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200}}","onlyNickname,noLogin,nullLogin,numberLogin,listLogin,list,text,nothing,number,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"]]],
  ["github conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okOne,okTextFalse,okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":500}}","errorNumber,errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusText,statusNull,statusBigint"]]],
  ["github list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null,\"repos\":[]}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesText,valuesObject,valuesNumber,valuesFalse"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyEmptyList,valuesEmpty"]]],
  ["github list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"o/a\",\"clone_url\":\"https://h/o/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://h/o/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["github list item",[["same","text,number,null,list,emptyObject"]]],
  ["github list full_name",[["{\".value.repos.0.full_name\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"]]],
  ["github list clone_url",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["github list private",[["{\".value.repos.0.private\":false}","absent,null,false"],["same","empty,text,five,zero,true,textFalse,list,object,emptyObject"]]],
  ["github list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":\"false\"}","textFalse"]]],
  ["github list updated_at",[["{\".value.repos.0.updated_at\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"]]],
  ["github list html_url",[["{\".value.repos.0.web_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"]]],
  ["github pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pull/1\",\"pr_number\":1,\"draft\":false,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["same","twoItems"]]],
  ["github pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pull/1\",\"pr_number\":1,\"draft\":false},\"calls\":2}","real"]]],
  ["github pr open item",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","text,number,null,list,emptyObject"]]],
  ["github pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["github pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 422: Unprocessable Entity (Validation Failed)\",\".value.status\":422,\".value.error_code\":\"github_api_error\",\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"github_api_error\",\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"Network: connection refused\",\".value.status\":0,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":null,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","empty"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","okListBody,okNullBody,okRaw"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"github_api_error\",\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":null,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":201,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","okOneEmptyObject,okLinksNull"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":201,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.error_code\":\"github_api_error\",\".value.body\":\"\"}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":500,\".value.error_code\":\"github_api_error\",\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"e\",\".value.status\":null,\".value.error_code\":\"github_api_error\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["github pr open head",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["github pr open head.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["github pr open base",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["github pr open base.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["github pr open html_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["github pr open number",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["github pr created html_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["github pr created number",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["gitlab conn body",[["{\"value\":{\"ok\":true,\"login\":\"uname\"}}","real"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200}}","onlyNickname,noLogin,nullLogin,numberLogin,listLogin,list,text,nothing,number,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"]]],
  ["gitlab conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okOne,okTextFalse,okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":500}}","errorNumber,errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusText,statusNull,statusBigint"]]],
  ["gitlab list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null,\"repos\":[]}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesText,valuesObject,valuesNumber,valuesFalse"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyEmptyList,valuesEmpty"]]],
  ["gitlab list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"g/a\",\"clone_url\":\"https://h/g/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"u\",\"web_url\":\"https://h/g/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["gitlab list item",[["same","text,number,null,list,emptyObject"]]],
  ["gitlab list path_with_namespace",[["{\".value.repos.0.full_name\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"]]],
  ["gitlab list http_url_to_repo",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitlab list visibility",[["{\".value.repos.0.private\":false}","absent,null"],["same","empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitlab list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":\"false\"}","textFalse"]]],
  ["gitlab list last_activity_at",[["{\".value.repos.0.updated_at\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["{\".value.repos.0.updated_at\":\"t\"}","text"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"]]],
  ["gitlab list web_url",[["{\".value.repos.0.web_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"]]],
  ["gitlab pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/g/p/-/merge_requests/2\",\"pr_number\":2,\"draft\":false,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["same","twoItems"]]],
  ["gitlab pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/g/p/-/merge_requests/2\",\"pr_number\":2,\"draft\":false},\"calls\":2}","real"]]],
  ["gitlab pr open item",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","text,number,null,list,emptyObject"]]],
  ["gitlab pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitlab pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 422: Unprocessable Entity (Validation Failed)\",\".value.status\":422,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"Network: connection refused\",\".value.status\":0,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":null,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","empty"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","okListBody,okNullBody,okRaw"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":null,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":201,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","okOneEmptyObject,okLinksNull"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":201,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"\"}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":500,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"e\",\".value.status\":null,\".value.error_code\":\"gitlab_api_error\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["gitlab pr open source_branch",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitlab pr open web_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["gitlab pr open target_branch",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitlab pr open iid",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["gitlab pr created web_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["gitlab pr created iid",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["bitbucket-cloud conn body",[["{\"value\":{\"ok\":true,\"login\":\"uname\"}}","real"],["{\"value\":{\"ok\":true,\"login\":\"n\"}}","onlyNickname"],["{\"value\":{\"ok\":true,\"login\":\"nick\"}}","emptyUsername"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200}}","noLogin,nullLogin,numberLogin,listLogin,list,text,nothing,number,rawText,emptyObject,protoKeys"]]],
  ["bitbucket-cloud conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okOne,okTextFalse,okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":500}}","errorNumber,errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusText,statusNull,statusBigint"]]],
  ["bitbucket-cloud list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null,\"repos\":[]}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesText,valuesObject,valuesNumber,valuesFalse"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyEmptyList,valuesEmpty"]]],
  ["bitbucket-cloud list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"t/a\",\"clone_url\":\"https://bb/t/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://bb/t/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["bitbucket-cloud list item",[["same","text,number,null,list,emptyObject"]]],
  ["bitbucket-cloud list full_name",[["{\".value.repos.length\":0}","absent,null,empty,five,zero,true,false,textFalse,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"t\"}","text"]]],
  ["bitbucket-cloud list is_private",[["{\".value.repos.0.private\":false}","absent,null,false"],["same","empty,text,five,zero,true,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":\"false\"}","textFalse"]]],
  ["bitbucket-cloud list updated_on",[["{\".value.repos.0.updated_at\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"]]],
  ["bitbucket-cloud list links",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list links.clone",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list links.clone.1.href",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list links.clone.1.name",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list links.html",[["{\".value.repos.0.web_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud list links.html.href",[["{\".value.repos.0.web_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"]]],
  ["bitbucket-cloud pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bb/pr/4\",\"pr_number\":4,\"draft\":false,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["same","twoItems"]]],
  ["bitbucket-cloud pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bb/pr/4\",\"pr_number\":4,\"draft\":false},\"calls\":2}","real"]]],
  ["bitbucket-cloud pr open item",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","text,number,null,list,emptyObject"]]],
  ["bitbucket-cloud pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["bitbucket-cloud pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 422: Unprocessable Entity (Validation Failed)\",\".value.status\":422,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"Network: connection refused\",\".value.status\":0,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":null,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","empty"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","okListBody,okNullBody,okRaw"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":null,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":201,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","okOneEmptyObject,okLinksNull"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":201,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"\"}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":500,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"e\",\".value.status\":null,\".value.error_code\":\"bitbucket_api_error\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["bitbucket-cloud pr open source",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open source.branch",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open source.branch.name",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open destination.branch.name",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open links",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open links.html",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr open links.html.href",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["bitbucket-cloud pr open id",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["bitbucket-cloud pr created links",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr created links.html",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-cloud pr created links.html.href",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["bitbucket-cloud pr created id",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["bitbucket-server conn body",[["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200}}","real,onlyNickname,emptyUsername,noLogin,nullLogin,numberLogin,listLogin,text,nothing,number,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"alice\"}}","list"]]],
  ["bitbucket-server conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okOne,okTextFalse,okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":500}}","errorNumber,errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusText,statusNull,statusBigint"]]],
  ["bitbucket-server list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null,\"repos\":[]}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesText,valuesObject,valuesNumber,valuesFalse"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyEmptyList,valuesEmpty"]]],
  ["bitbucket-server list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"PROJ/a\",\"clone_url\":\"http://bb/scm/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":null,\"web_url\":\"https://bb/projects/PROJ/repos/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["bitbucket-server list item",[["same","text,number,null,list,emptyObject"]]],
  ["bitbucket-server list slug",[["{\".value.repos.0.full_name\":\"PROJ/A\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"PROJ/t\"}","text"],["{\".value.repos.0.full_name\":\"PROJ/false\"}","textFalse"]]],
  ["bitbucket-server list name",[["same","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list project",[["{\".value.repos.0.full_name\":\"a\"}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list project.key",[["{\".value.repos.0.full_name\":\"a\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"t/a\"}","text"],["{\".value.repos.0.full_name\":\"false/a\"}","textFalse"]]],
  ["bitbucket-server list public",[["same","absent,null,empty,text,five,zero,false,textFalse,list,object,emptyObject"],["{\".value.repos.0.private\":false}","true"]]],
  ["bitbucket-server list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":\"false\"}","textFalse"]]],
  ["bitbucket-server list links",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list links.clone",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list links.clone.1.href",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list links.clone.1.name",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list links.self",[["{\".value.repos.0.web_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server list links.self.0.href",[["{\".value.repos.0.web_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"]]],
  ["bitbucket-server pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bbs/pr/5\",\"pr_number\":5,\"draft\":false,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["same","twoItems"]]],
  ["bitbucket-server pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://bbs/pr/5\",\"pr_number\":5,\"draft\":false},\"calls\":2}","real"]]],
  ["bitbucket-server pr open item",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","text,number,null,list,emptyObject"]]],
  ["bitbucket-server pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["bitbucket-server pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 422: Unprocessable Entity (Validation Failed)\",\".value.status\":422,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"nf\"}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"Network: connection refused\",\".value.status\":0,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":null,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","empty"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","okListBody,okNullBody,okRaw"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":null,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":201,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","okOneEmptyObject,okLinksNull"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":201,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"\"}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":500,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"e\",\".value.status\":null,\".value.error_code\":\"bitbucket_server_api_error\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["bitbucket-server pr open fromRef",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open fromRef.displayId",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open toRef.displayId",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open links",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open links.self",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr open links.self.0.href",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["bitbucket-server pr open id",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["same","five"],["{\".value.pr_number\":0}","zero"]]],
  ["bitbucket-server pr created links",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr created links.self",[["{\".value.pr_url\":null}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["bitbucket-server pr created links.self.0.href",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["bitbucket-server pr created id",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["same","five"],["{\".value.pr_number\":0}","zero"]]],
  ["gitea conn body",[["{\"value\":{\"ok\":true,\"login\":\"octo\"}}","real"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200}}","onlyNickname,noLogin,nullLogin,numberLogin,listLogin,list,text,nothing,number,rawText,emptyObject,protoKeys"],["{\"value\":{\"ok\":true,\"login\":\"\"}}","emptyUsername"]]],
  ["gitea conn reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200}}","okOne,okTextFalse,okNull,okAbsent"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":500}}","errorNumber,errorNull"],["{\"value\":{\"ok\":false,\"error\":\"e\",\"status\":null}}","statusText,statusNull,statusBigint"]]],
  ["gitea list reply",[["{\"value\":{\"ok\":false,\"error\":\"HTTP 401: Unauthorized\",\"status\":401,\"repos\":[]}}","unauthorized"],["{\"value\":{\"ok\":false,\"error\":\"Network: connection refused\",\"status\":0,\"repos\":[]}}","network"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":null,\"repos\":[]}}","empty"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":null,\"repos\":[]}}","okOnly"],["{\"value\":{\"ok\":false,\"error\":\"auth_failed\",\"status\":200,\"repos\":[]}}","okFlag,okTextFalse"],["{\"value\":{\"ok\":false,\"error\":\"unexpected reply: not the API of this type of service\",\"status\":200,\"repos\":[]}}","bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,valuesAbsent,valuesNull,valuesText,valuesObject,valuesNumber,valuesFalse"],["{\"value\":{\"ok\":true,\"repos\":[]}}","bodyEmptyList,valuesEmpty"]]],
  ["gitea list case",[["{\"value\":{\"ok\":true,\"repos\":[{\"full_name\":\"o/a\",\"clone_url\":\"https://h/o/a.git\",\"private\":true,\"description\":\"d\",\"updated_at\":\"t\",\"web_url\":\"https://h/o/a\"}]}}","real"],["{\".value.repos.length\":2}","twoItems"]]],
  ["gitea list item",[["same","text,number,null,list,emptyObject"]]],
  ["gitea list full_name",[["{\".value.repos.0.full_name\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.full_name\":\"\"}","empty"],["{\".value.repos.0.full_name\":\"t\"}","text"],["{\".value.repos.0.full_name\":\"false\"}","textFalse"]]],
  ["gitea list clone_url",[["{\".value.repos.length\":0}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea list private",[["{\".value.repos.0.private\":false}","absent,null,false"],["same","empty,text,five,zero,true,textFalse,list,object,emptyObject"]]],
  ["gitea list description",[["{\".value.repos.0.description\":\"\"}","absent,null,empty,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.description\":\"t\"}","text"],["{\".value.repos.0.description\":\"false\"}","textFalse"]]],
  ["gitea list updated_at",[["{\".value.repos.0.updated_at\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.updated_at\":\"\"}","empty"],["same","text"],["{\".value.repos.0.updated_at\":\"false\"}","textFalse"]]],
  ["gitea list html_url",[["{\".value.repos.0.web_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.repos.0.web_url\":\"\"}","empty"],["{\".value.repos.0.web_url\":\"t\"}","text"],["{\".value.repos.0.web_url\":\"false\"}","textFalse"]]],
  ["gitea pr open case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pulls/3\",\"pr_number\":3,\"draft\":false,\"already_open\":true},\"calls\":1}","real"],["{\".value.already_open\":\"<missing>\",\".calls\":2}","noMatchBranch"],["same","twoItems"]]],
  ["gitea pr created case",[["{\"value\":{\"ok\":true,\"pr_url\":\"https://h/o/r/pulls/3\",\"pr_number\":3,\"draft\":false},\"calls\":2}","real"]]],
  ["gitea pr open item",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","text,number,null,list,emptyObject"]]],
  ["gitea pr list reply",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","unauthorized,network,empty,okOnly,okFlag,okTextFalse,bodyObject,bodyText,bodyNull,bodyNumber,bodyRaw,bodyEmptyList,valuesAbsent,valuesNull,valuesEmpty,valuesText,valuesObject,valuesNumber,valuesFalse"]]],
  ["gitea pr create reply",[["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 422: Unprocessable Entity (Validation Failed)\",\".value.status\":422,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"{\\\"message\\\":\\\"Validation Failed\\\"}\"}","unprocessable"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\",\".calls\":3}","notFound"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 404: Not Found\",\".value.status\":404,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"nf\",\".calls\":3}","notFoundText"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"Network: connection refused\",\".value.status\":0,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","network"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":null,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","empty"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","okListBody,okNullBody,okRaw"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":200,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"text\"}","okTextBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":null,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","okNoBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"unexpected reply: not the API of this type of service\",\".value.status\":201,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","okOneEmptyObject,okLinksNull"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":201,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","okFlag"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"HTTP 500: x\",\".value.status\":500,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"\"}","failedObjectBody"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"auth_failed\",\".value.status\":500,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"x\"}","failedNoError"],["{\".value.ok\":false,\".value.pr_url\":\"<missing>\",\".value.pr_number\":\"<missing>\",\".value.draft\":\"<missing>\",\".value.error\":\"e\",\".value.status\":null,\".value.error_code\":\"gitea_api_error\",\".value.body\":\"x\"}","failedStatusText"]]],
  ["gitea pr open head",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open head.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open base",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open base.ref",[["{\".value.already_open\":\"<missing>\",\".calls\":2}","absent,null,empty,text,five,zero,true,false,textFalse,list,object,emptyObject"]]],
  ["gitea pr open html_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["gitea pr open number",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
  ["gitea pr created html_url",[["{\".value.pr_url\":null}","absent,null,five,zero,true,false,list,object,emptyObject"],["{\".value.pr_url\":\"\"}","empty"],["{\".value.pr_url\":\"t\"}","text"],["{\".value.pr_url\":\"false\"}","textFalse"]]],
  ["gitea pr created number",[["{\".value.pr_number\":null}","absent,null,empty,text,true,false,textFalse,list,object,emptyObject"],["{\".value.pr_number\":5}","five"],["{\".value.pr_number\":0}","zero"]]],
];
