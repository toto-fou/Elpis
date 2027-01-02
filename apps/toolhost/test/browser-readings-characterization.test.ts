// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-readings-characterization.test.ts — what the browser tools read of the model's arguments and of the service's replies, form by form, through the tools as the host serves them: `pw_chain` steps as sent to `/chain`, `pw_session` viewports, `PLAYWRIGHT_WAIT_MAX_S`, the error text of a condition wait, upload content types, the `/start` reply (the owner recorded), `/sessions` items (a filtered list, the active tab recalled after a timeout). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { getPwSessionOwner } from "@elpis/browser";
import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { browserFamily } from "../src/mcp/browser";
import { uploadFiles } from "../src/mcp/browser/fichiers";
import { journalMuet } from "./aides";
import { FauxNavigateur, SESSION, SITE } from "./faux-navigateur";

const folder = mkdtempSync(path.join(tmpdir(), "elpis-browser-readings-"));
let fake: FauxNavigateur;
const open: ConnexionEnMemoire[] = [];

beforeAll(async () => {
  fake = await FauxNavigateur.demarrer();
});

afterEach(async () => {
  for (const c of open.splice(0)) await c.fermer();
  vi.unstubAllEnvs();
  fake.reinitialiser();
});

afterAll(async () => {
  FauxNavigateur.debrancher();
  await fake.arreter();
  rmSync(folder, { recursive: true, force: true });
});

interface Caller {
  appeler: (tool: string, args: Dict, meta: Dict) => Promise<Dict>;
}

/** A client of the browser tools, with a session started for bob. */
async function client(): Promise<Caller> {
  fake.brancher();
  vi.stubEnv("PW_OWNERS_DIR", path.join(folder, "owners"));
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  server.enregistrerFamille("browser", browserFamily({ journal: journalMuet }).outils);
  const connection = await ouvrirEnMemoire(server);
  open.push(connection);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(connection.transport);
  const b: Caller = {
    appeler: async (tool, args, meta) =>
      (await c.callTool({ name: tool, arguments: args, _meta: meta })) as Dict,
  };
  await b.appeler("pw_session", { action: "start", url: `${SITE}/` }, { username: "bob" });
  return b;
}

const text = (r: Dict): string => ((r["content"] as Dict[])[0] as Dict)["text"] as string;

// prettier-ignore
const STEPS: [step: Dict, sent: Dict][] = [
  [{ do: "click", target: "role=button|name=OK" }, { type: "click", by_role: "button", by_name: "OK", selector: "OK" }],
  [{ action: "fill", target: "label=Email", v: "a@b.c" }, { type: "fill", by_label: "Email", selector: "label=Email", text: "a@b.c" }],
  [{ type: "press", v: "Enter" }, { type: "press", key: "Enter" }],
  [{ do: "select", target: "css=#c", value: "x" }, { value: "x", type: "select", by_css: "#c", selector: "#c" }],
  [{ do: "", type: "click", target: "text=Buy" }, { type: "click", by_text: "Buy", selector: "Buy" }],
  [{ do: null, action: "hover", target: "placeholder=Nom" }, { type: "hover", by_placeholder: "Nom", selector: "placeholder=Nom" }],
  [{ do: "click", target: "" }, { target: "", type: "click" }],
  [{ do: "fill", target: "label=X", v: "", text: "keep" }, { text: "keep", type: "fill", by_label: "X", selector: "label=X" }],
  [{ do: "fill", target: "label=X", v: 0 }, { type: "fill", by_label: "X", selector: "label=X", text: 0 }],
  [{ do: "press", value: "Tab" }, { type: "press", key: "Tab" }],
  [{ do: "click", target: "ref=e12|nth=2" }, { type: "click", ref: "e12", nth: 2, selector: "ref:e12" }],
  [{ do: "click", target: "test_id=save" }, { type: "click", by_test_id: "save", selector: '[data-testid="save"]' }],
  [{ do: "click", target: "xpath=//a" }, { type: "click", by_xpath: "//a", selector: "xpath=//a" }],
  [{ do: "click", target: "role=button" }, { type: "click", by_role: "button" }],
  [{ do: "click", target: "name=Go" }, { type: "click", by_name: "Go" }],
  [{ do: "click", target: "text=Buy", selector: "#keep" }, { selector: "#keep", type: "click", by_text: "Buy" }],
  [{ do: "click", target: "#x" }, { type: "click", selector: "#x" }],
  [{ do: [], type: "click" }, { type: "click" }],
  [{ do: "click", target: "css=#a", v: null, value: "z" }, { type: "click", by_css: "#a", selector: "#a", text: "z" }],
  [{ do: "click", target: 0 }, { target: 0, type: "click" }],
  [{ do: "select_option", v: "x", value: "y" }, { value: "y", type: "select_option" }],
  [{ do: "click", target: "role=link|name=", type: "x" }, { type: "click", by_role: "link" }],
  [{ do: "fill", target: "label=X", v: "new", text: 5 }, { text: 5, type: "fill", by_label: "X", selector: "label=X" }],
  // behaviour change: a verb that is not text is not sent (was sent as is); a value of the step that is not text, null or empty is kept (0 was replaced by `v`)
  [{ do: 1, target: "#x" }, { selector: "#x" }],
  [{ do: { a: 1 }, target: "#x" }, { selector: "#x" }],
  [{ do: true }, {}],
  [{ do: "fill", target: "label=X", v: "new", text: 0 }, { text: 0, type: "fill", by_label: "X", selector: "label=X" }],
];

// prettier-ignore
const VIEWPORTS: [string, Dict | "absent"][] = [
  ["+1280x-720", { width: 1280, height: -720 }], ["0x0", { width: 0, height: 0 }], ["abcx720", "absent"],
  ["1280x720x3", "absent"],
  // behaviour change: `_` between digits and non-ASCII digits are no integer
  ["1_280x720", "absent"], ["\u0661\u0662\u0668\u0660x720", "absent"],
];

// prettier-ignore
const WAIT_MAX: [string | null, number][] = [
  [null, 300], ["0", 1], [" 0 ", 1], ["+0", 1], ["12", 12],
  // behaviour change: a value that is no integer gives the default 300, warned once (abc, blank and 0.0 failed every call; 1_0 read 10, U+0660 read 0)
  ["abc", 300], ["", 300], ["0.0", 300], ["1_0", 300], ["\u0660", 300],
];

// prettier-ignore
const WAIT_ERRORS: [Dict | string, string][] = [
  [{ error: "boom" }, "boom"], [{ error: "" }, "wait failed (500)"], [{}, "wait failed (500)"],
  [{ error: null }, "wait failed (500)"], ["text body", "text body"], [{ error: "x", code: "c", fix: "f" }, "x"],
  // behaviour change: an `error` that is not text (the service always sends text) is not printed
  [{ error: 5 }, "wait failed (500)"], [{ error: true }, "wait failed (500)"], [{ error: { a: 1 } }, "wait failed (500)"],
  [{ error: ["a"] }, "wait failed (500)"],
];

// prettier-ignore
const CONTENT_TYPES: [string, string][] = [
  ["a.txt", "text/plain"], ["a.TXT", "text/plain"], ["a.PY", "text/x-python"], ["a.b.c.md", "text/markdown"],
  ["a.tar.gz", "application/x-tar"], ["a.tgz", "application/x-tar"], ["a.svgz", "image/svg+xml"],
  ["a.json.gz", "application/json"], ["a.Z", "application/octet-stream"], [".bashrc", "application/octet-stream"],
  ["Makefile", "application/octet-stream"], ["noext.", "application/octet-stream"], ["a.mjs", "text/javascript"],
  ["a.wasm", "application/wasm"], ["x.webmanifest", "application/manifest+json"], ["x.jpg", "image/jpeg"],
  ["foo:bar.png", "image/png"], ["data:text/html,x", "application/octet-stream"],
  // behaviour change: a name is typed by its extension, never read as a URL (`scheme:` cut, `data:` type)
  ["ab:.png", "image/png"], ["data:x,y.png", "image/png"],
];

describe("pw_chain: each step as the service receives it", () => {
  it.each(STEPS)("%j", async (step, sent) => {
    const b = await client();
    fake.vues.length = 0;
    await b.appeler(
      "pw_chain",
      { session_id: SESSION, actions: [step], observe: false },
      { username: "bob" },
    );
    const body = fake.vues.find((v) => v.chemin === "/chain");
    expect(body && (JSON.parse(body.corps) as Dict)["actions"]).toEqual([sent]);
  });

  it("a target that is not text is sent as it is (behaviour change: it failed the call)", async () => {
    const b = await client();
    fake.vues.length = 0;
    await b.appeler(
      "pw_chain",
      { session_id: SESSION, actions: [{ do: "click", target: 5 }], observe: false },
      { username: "bob" },
    );
    const body = fake.vues.find((v) => v.chemin === "/chain");
    expect(body && (JSON.parse(body.corps) as Dict)["actions"]).toEqual([{ target: 5, type: "click" }]);
  });
});

describe("pw_session start: viewport (beyond error-outcomes-browser.test.ts)", () => {
  it.each(VIEWPORTS)("%j", async (viewport, sent) => {
    const b = await client();
    fake.vues.length = 0;
    await b.appeler("pw_session", { action: "start", url: `${SITE}/`, viewport }, { username: "bob" });
    const body = JSON.parse(fake.vues.find((v) => v.chemin === "/start")?.corps ?? "{}") as Dict;
    expect(body["viewport"] ?? "absent").toEqual(sent);
  });
});

describe("pw_session start: the language", () => {
  it("only the one asked for is an option of the session, the default goes apart", async () => {
    const b = await client();
    const sent = async (args: Dict): Promise<unknown[]> => {
      fake.vues.length = 0;
      await b.appeler("pw_session", { action: "start", url: `${SITE}/`, ...args }, { username: "bob" });
      const body = JSON.parse(fake.vues.find((v) => v.chemin === "/start")?.corps ?? "{}") as Dict;
      return [body["locale"] ?? "absent", body["default_locale"]];
    };
    expect(await sent({})).toEqual(["absent", "fr-FR"]);
    expect(await sent({ locale: "de-DE" })).toEqual(["de-DE", "fr-FR"]);
  });
});

describe("pw_wait: PLAYWRIGHT_WAIT_MAX_S, the bound of a condition wait in seconds", () => {
  it.each(WAIT_MAX)("%j", async (value, budget) => {
    const b = await client();
    if (value !== null) vi.stubEnv("PLAYWRIGHT_WAIT_MAX_S", value);
    vi.stubEnv("PLAYWRIGHT_WAIT_CHUNK_MS", "600000");
    fake.vues.length = 0;
    fake.imposees.set("POST /wait_for_dynamic", [[200, { status: "visible" }]]);
    const args = { session_id: SESSION, target: "css=#x", condition: "visible", max_wait_s: 300 };
    await b.appeler("pw_wait", args, { username: "bob" });
    const sent = fake.vues.find((v) => v.chemin === "/wait_for_dynamic")?.corps ?? "{}";
    expect(Math.ceil(Number((JSON.parse(sent) as Dict)["timeout"]) / 1000)).toBe(budget);
  });
});

describe("pw_wait condition: the text of a failure of the service", () => {
  it.each(WAIT_ERRORS)("%j", async (body, message) => {
    const b = await client();
    fake.imposees.set("POST /wait_for_dynamic", [[500, body]]);
    const r = await b.appeler(
      "pw_wait",
      { session_id: SESSION, target: "css=#x", condition: "visible", max_wait_s: 2 },
      { username: "bob" },
    );
    expect((JSON.parse(text(r)) as Dict)["message"]).toBe(message);
  });
});

describe("pw_act upload: the content type of a file given by name", () => {
  it.each(CONTENT_TYPES)("%j", async (name, type) => {
    const r = await uploadFiles([{ name, content_base64: "eA==" }], "bob");
    expect("fichiers" in r ? r.fichiers.map((f) => f.mime_type) : r).toEqual([type]);
  });
});

/** The `error` a tool result carries (`null` without one), or "array" for a list. */
function errorOf(r: Dict): unknown {
  const v = JSON.parse(text(r)) as unknown;
  return Array.isArray(v) ? "array" : ((v as Dict)["error"] ?? null);
}

// prettier-ignore
const START_REPLIES: [reply: [number, Dict | string], id: string, owner: string | null, error: unknown][] = [
  [[200, { status: "started", session_id: "st1" }], "st1", "bob", null],
  [[200, { session_id: "st4", error: "" }], "st4", "bob", ""],
  [[200, { session_id: "st5", error: "boom" }], "st5", null, "boom"],
  [[200, { session_id: "st6", ok: false }], "st6", null, null],
  [[409, { error: "open", code: "session_options_need_new_session", session_id: "st7" }], "st7", null, "session_options_need_new_session"],
  // behaviour change: a reply that does not read records no owner and says so
  [[200, { session_id: 71 }], "71", null, "invalid_response"],
  [[200, { session_id: "st8", error: null }], "st8", null, "invalid_response"],
  [[200, { session_id: "st9", ok: "no" }], "st9", null, "invalid_response"],
  [[200, "[1, 2]"], "st10", null, "invalid_response"],
];

describe("pw_session start: the reply of /start, the owner recorded", () => {
  it.each(START_REPLIES)("%j", async (reply, id, owner, error) => {
    const b = await client();
    fake.imposees.set("POST /start", [reply]);
    const r = await b.appeler("pw_session", { action: "start", url: `${SITE}/x` }, { username: "bob" });
    expect([await getPwSessionOwner(id), errorOf(r)]).toEqual([owner, error]);
  });
});

/** What a filtered list returns: the ids kept and their count (with `complete` when it is sent), the reply as it came, or the failure text. */
async function filtered(b: Caller, sessions: unknown): Promise<Dict | string> {
  fake.imposees.set("GET /sessions", [[200, { sessions }]]);
  const r = await b.appeler("pw_session", { action: "list", url_filter: "SHOP" }, { username: "bob" });
  if (r["isError"] === true) return text(r);
  const d = JSON.parse(text(r)) as Dict;
  if (!Array.isArray(d["sessions"])) return { sessions: d["sessions"] };
  const kept = (d["sessions"] as Dict[]).map((s) => s["session_id"]);
  return { kept, count: d["filtered_count"], ...("complete" in d ? { complete: d["complete"] } : {}) };
}

const item = (id: string, autres: Dict): Dict => ({ session_id: id, tabs: 1, active_tab: 0, ...autres });

// prettier-ignore
const LISTED: [sessions: unknown, outcome: Dict | string][] = [
  [[item("a", { url: "https://shop.example/x" }), item("b", { url: "https://other.example/" })], { kept: ["a"], count: 1 }],
  [[item("c", { url: "?", origin: "https://Shop.example" })], { kept: ["c"], count: 1 }],
  // behaviour change: a session that does not read is left out and the list says it is not complete
  [[5, item("a", { url: "https://shop.example/" })], { kept: ["a"], count: 1, complete: false }],
  [[item("d", { url: 5 })], { kept: [], count: 0, complete: false }],
  [[item("e", { url: null, origin: "https://shop.example" })], { kept: [], count: 0, complete: false }],
  [[{ session_id: "f", url: "https://shop.example/" }], { kept: [], count: 0, complete: false }],
  [[item("g", { url: "https://shop.example/", origin: null })], { kept: [], count: 0, complete: false }],
  ["x", { sessions: "x" }],
];

describe("pw_session list with a url filter: the listed sessions as read", () => {
  it.each(LISTED)("%j", async (sessions, outcome) => {
    expect(await filtered(await client(), sessions)).toEqual(outcome);
  });

  it("a failure of the service is returned as it came", async () => {
    const b = await client();
    fake.imposees.set("GET /sessions", [[500, { code: "browser_error", error: "boom" }]]);
    const r = await b.appeler("pw_session", { action: "list", url_filter: "SHOP" }, { username: "bob" });
    expect(JSON.parse(text(r))).toMatchObject({ ok: false, error: "browser_error", message: "boom" });
  });
});

/** The tab recalled in a timeout of pw_act: index, tabs and url of the hint, then the `active_tab` and `total_tabs` fields; `null` without a hint. */
async function recalled(b: Caller, reply: [number, Dict]): Promise<unknown[] | null> {
  fake.imposees.set("POST /action", [
    [500, { code: "timeout", error: "locator.click: Timeout 10000ms exceeded." }],
  ]);
  fake.imposees.set("GET /sessions", [reply]);
  const r = await b.appeler(
    "pw_act",
    { session_id: SESSION, action: "click", target: "css=#x", observe: false },
    { username: "bob" },
  );
  const d = JSON.parse(text(r)) as Dict;
  const hint = /\[Actions run on tab index (.*) of (.*) tabs \((.*)\): /u.exec(String(d["message"]));
  return hint === null ? null : [hint[1], hint[2], hint[3], d["active_tab"], d["total_tabs"]];
}

const tab = (autres: Dict): [number, Dict] => [200, { sessions: [{ session_id: SESSION, ...autres }] }];

// prettier-ignore
const TAB_REPLIES: [reply: [number, Dict], hint: unknown[] | null][] = [
  [tab({ tabs: 2, active_tab: 1, url: "https://u.example/" }), ["1", "2", "https://u.example/", 1, 2]],
  [tab({ tabs: 1, active_tab: 0, url: "https://u.example/" }), null],
  [[200, { sessions: [{ session_id: "sessCCCC3333", tabs: 2, active_tab: 1, url: "https://u.example/" }] }], null],
  // behaviour change: a session that does not read recalls no tab
  [tab({ tabs: "3", active_tab: 1, url: "https://u.example/" }), null],
  [tab({ tabs: 3, active_tab: "1", url: "https://u.example/" }), null],
  [tab({ tabs: 3, active_tab: 1, url: 5 }), null],
  [tab({ tabs: 2, active_tab: 0 }), null],
  [[200, { sessions: [5, { session_id: SESSION, tabs: 2, active_tab: 0, url: "https://u.example/" }] }], ["0", "2", "https://u.example/", 0, 2]],
  [[500, { error: "boom" }], null],
  [[200, { sessions: "x" }], null],
];

describe("pw_act timeout: the active tab recalled from /sessions", () => {
  it.each(TAB_REPLIES)("%j", async (reply, hint) => {
    expect(await recalled(await client(), reply)).toEqual(hint);
  });
});
