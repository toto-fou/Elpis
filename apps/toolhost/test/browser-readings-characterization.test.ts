// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-readings-characterization.test.ts — what the browser tools read of the model's arguments and of the service's replies, form by form, through the tools as the host serves them: `pw_chain` steps as sent to `/chain`, `pw_session` viewports, `PLAYWRIGHT_WAIT_MAX_S`, the error text of a condition wait, upload content types. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { familleBrowser } from "../src/mcp/browser";
import { fichiersUpload } from "../src/mcp/browser/fichiers";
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
  server.enregistrerFamille("browser", familleBrowser({ journal: journalMuet }).outils);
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
  // behaviour change: `_` between digits and non-ASCII digits are no integer (were read by Python's int())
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
  // behaviour change: an `error` that is not text (the service always sends text) is not printed in Python's spelling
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
    const r = await fichiersUpload([{ name, content_base64: "eA==" }], "bob");
    expect("fichiers" in r ? r.fichiers.map((f) => f.mime_type) : r).toEqual([type]);
  });
});
