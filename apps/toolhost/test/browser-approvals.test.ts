// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-approvals.test.ts — the user's say in where the browser goes: the address given to each tool, a page of another site reached by a link, what a site loads, what the agent's own code asks for, the sandbox itself, a name that moves to the local network; nothing asked when no rule asks. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import { ClientBrut } from "@elpis/mcp-tools/test";
import { networkApproval, setNetworkApproval } from "@elpis/sandbox";
import type { AskedDestination } from "@elpis/sandbox";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { browserTools } from "../src/mcp/browser";
import { browserOverrides, sitesOpen, visitApproved } from "../src/mcp/browser/sandbox-service";
import { journalMuet } from "./aides";
import { FauxNavigateur, SESSION } from "./faux-navigateur";

const folder = mkdtempSync(path.join(tmpdir(), "elpis-browser-approvals-"));
const before = networkApproval();
let browser: FauxNavigateur;
let connection: ConnexionEnMemoire;
let client: ClientBrut;
let account = 0;
let username = "";
const asked: AskedDestination[] = [];
/** Hosts the user refuses, and whether a rule asks at all. */
const refused = new Set<string>();
let asks = true;

beforeAll(async () => {
  browser = await FauxNavigateur.demarrer();
});

beforeEach(async () => {
  browser.brancher();
  browserOverrides.judge = () => async (host) =>
    host === "closed.example"
      ? { ok: false, rule: "list", reason: "not allowed" }
      : { ok: true, addresses: [], local: host.endsWith(".lan") };
  username = `bob${++account}`;
  asked.length = 0;
  refused.clear();
  asks = true;
  setNetworkApproval({
    asks: () => asks,
    approved: async (_uid, d) => (asked.push(d), d.covered === true || !refused.has(d.host)),
  });
  vi.stubEnv("PW_OWNERS_DIR", path.join(folder, "owners"));
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  server.enregistrerFamille("browser", browserTools({ ax: () => null, journal: journalMuet }));
  connection = await ouvrirEnMemoire(server);
  client = new ClientBrut(connection.transport);
  await client.demarrer();
  await client.initialiser();
});

afterEach(async () => {
  await connection.fermer();
  vi.unstubAllEnvs();
  browser.reinitialiser();
});

afterAll(async () => {
  setNetworkApproval(before);
  FauxNavigateur.debrancher();
  await browser.arreter();
  rmSync(folder, { recursive: true, force: true });
});

/** Result of a tool; a refusal comes as text alone. */
async function use(tool: string, args: Dict): Promise<Dict> {
  const r = await client.appeler(tool, args, { username });
  const result = (r["structuredContent"] as { result: Dict } | undefined)?.result;
  return result ?? (JSON.parse((r["content"] as { text: string }[])[0]!.text) as Dict);
}
const start = (url: string): Promise<Dict> => use("pw_session", { action: "start", url });
const act = (args: Dict): Promise<Dict> => use("pw_act", { session_id: SESSION, ...args });
/** The next gesture leaves the page on `url`. */
async function follow(url: string): Promise<Dict> {
  browser.imposees.set("GET /url", [[200, { url: "https://a.example/" }], ...Array(4).fill([200, { url }])]);
  return act({ action: "click", target: "text=Next" });
}
/** Gestures and pages the service was asked for. */
const played = (): string[] =>
  browser.vues.filter((v) => v.methode === "POST").map((v) => `${v.chemin} ${v.corps}`);
const hosts = (): string[] => asked.map((d) => `${d.host}:${d.port}`);

describe("where the browser of a sandbox goes", () => {
  it("the address given to a tool is asked before the browser goes there; refused, nothing is sent", async () => {
    await start("http://localhost:8000/");
    browser.vues.length = 0;
    refused.add("no.example");
    for (const open of [
      () => start("https://no.example/"),
      () => act({ action: "goto", url: "http://no.example:8080/" }),
      () => use("pw_page", { session_id: SESSION, action: "tab_new", value: "https://no.example" }),
      () =>
        use("pw_chain", {
          session_id: SESSION,
          actions: [{ do: "scroll" }, { do: "goto", url: "https://no.example/a" }],
        }),
    ]) {
      const r = await open();
      expect(r).toMatchObject({ error: "site_not_approved" });
      expect(r["message"]).toContain("no.example");
    }
    expect(hosts()).toEqual(["no.example:443", "no.example:8080", "no.example:443", "no.example:443"]);
    expect(asked[0]).toEqual({ host: "no.example", port: 443, local: false, by: "browser", covered: false });
    expect(played()).toEqual([]);
  });

  it("each address is asked, the page it shows is not; the sandbox itself and what its network refuses are not either", async () => {
    await start("https://a.example/");
    await act({ action: "goto", url: "https://a.example/2" });
    await act({ action: "click", target: "text=Next" });
    expect(hosts()).toEqual(["a.example:443", "a.example:443"]);
    await act({ action: "goto", url: "http://localhost:8000/" });
    await act({ action: "goto", url: "http://127.0.0.1:8000/" });
    expect(await act({ action: "goto", url: "https://closed.example/" })).toMatchObject({
      error: "url_blocked",
    });
    expect(asked).toHaveLength(2);
    await act({ action: "goto", url: "https://127.a.example/" });
    expect(hosts().at(-1)).toBe("127.a.example:443");
  });

  it("a link to another site: asked before its page is shown or used, once; refused, the browser can only leave it", async () => {
    await start("https://a.example/");
    expect(await follow("https://b.example/x")).not.toHaveProperty("error");
    expect(hosts()).toEqual(["a.example:443", "b.example:443"]);
    expect(await follow("https://www.b.example/")).not.toHaveProperty("error");
    expect(asked).toHaveLength(2);

    refused.add("no.example");
    expect(await follow("https://no.example/")).toMatchObject({
      error: "site_not_approved",
      session_id: SESSION,
    });
    browser.imposees.set("GET /url", Array(4).fill([200, { url: "https://no.example/" }]));
    const gestures = played().length;
    for (const [tool, args] of [
      ["pw_find", { target: "text=x" }],
      ["pw_page", { action: "text" }],
      ["pw_wait", { target: "text=x", condition: "visible" }],
      ["pw_act", { action: "click", target: "text=x" }],
    ] as const)
      expect(await use(tool, { session_id: SESSION, ...args }), tool).toMatchObject({
        error: "site_not_approved",
      });
    expect(played()).toHaveLength(gestures);
    browser.imposees.set("GET /url", []);
    expect(await act({ action: "goto", url: "https://a.example/" })).not.toHaveProperty("error");
  });

  it("an address that leads to another site: asked for that one too, the session is given back", async () => {
    refused.add("b.example");
    browser.imposees.set("GET /url", [[200, { url: "https://b.example/" }]]);
    expect(await start("https://a.example/")).toMatchObject({
      error: "site_not_approved",
      session_id: SESSION,
    });
  });

  it("a chain is told the sites open so far", async () => {
    await start("https://www.a.example/");
    await use("pw_chain", {
      session_id: SESSION,
      actions: [{ do: "goto", url: "http://nas.lan:5000/" }, { do: "scroll" }],
    });
    expect(JSON.parse(played().at(-1)!.replace("/chain ", ""))).toMatchObject({
      sites: ["a.example", "nas.lan"],
    });
  });

  it("no rule asks: the page is not even read", async () => {
    asks = false;
    await start("https://a.example/");
    const reads = browser.vues.filter((v) => v.chemin === "/url").length;
    await use("pw_chain", { session_id: SESSION, actions: [{ do: "scroll" }] });
    expect(browser.vues.filter((v) => v.chemin === "/url").length - reads).toBeLessThanOrEqual(1);
    expect(JSON.parse(played().at(-1)!.replace("/chain ", ""))).not.toHaveProperty("sites");
  });
});

it("a page whose address the service does not give is neither read nor acted on", async () => {
  await start("https://a.example/");
  browser.imposees.set("GET /url", Array(4).fill([200, {}]));
  browser.vues.length = 0;
  expect(await act({ action: "click", target: "text=Next" })).toMatchObject({ error: "site_not_approved" });
  expect(played()).toEqual([]);
  browser.imposees.set("GET /url", [[410, { error: "Session expired." }]]);
  expect(await act({ action: "click", target: "text=Next" })).toMatchObject({ error: "session_expired" });
});

describe("what the pages ask for", () => {
  const covered = async (...d: Parameters<typeof visitApproved> extends [string, ...infer R] ? R : never) => {
    await visitApproved(username, ...d);
    return asked.at(-1)?.covered;
  };

  it("a site let open stays so, however many hosts its pages ask for", async () => {
    await visitApproved(username, "a.example", 443, false, "address");
    for (let i = 0; i < 2100; i++) await visitApproved(username, `cdn${i}.example`, 443, false, "content");
    expect(sitesOpen(username)).toEqual(["a.example"]);
    expect(await covered("late.example", 443, false, "content")).toBe(true);
  });

  it("a site let open comes with what it loads from the internet; the local network is asked", async () => {
    expect(await covered("a.example", 443, false, "address")).toBe(false);
    expect(await covered("a.example", 443, false, "content")).toBe(true);
    expect(await covered("cdn.example", 443, false, "content")).toBe(true);
    expect(await covered("nas.lan", 80, true, "content")).toBe(false);
    expect(await covered("nas.lan", 80, true, "content")).toBe(true);
  });

  it("without a site let open, nothing passes as its content", async () => {
    expect(await covered("cdn.example", 443, false, "content")).toBe(false);
    refused.add("a.example");
    await covered("a.example", 443, false, "address");
    expect(await covered("other.example", 443, false, "content")).toBe(false);
  });

  it("the agent's own code: each new host is asked, those of the sites already joined are not", async () => {
    await covered("a.example", 443, false, "address");
    await covered("cdn.example", 443, false, "content");
    expect(await covered("a.example", 443, false, "script")).toBe(true);
    expect(await covered("cdn.example", 443, false, "script")).toBe(true);
    expect(await covered("evil.example", 443, false, "script")).toBe(false);
  });

  it("a name let open on the internet that moves to the local network is asked again", async () => {
    await covered("a.example", 443, false, "address");
    expect(await covered("a.example", 443, true, "content")).toBe(false);
    asked.length = 0;
    await visitApproved(username, "b.example", 443, false, "content");
    await visitApproved(username, "b.example", 443, false, "page");
    expect(asked.map((d) => d.covered)).toEqual([true, false]);
    await visitApproved(username, "b.example", 443, false, "page");
    expect(asked).toHaveLength(2);
  });

  it("what was refused stays to be asked", async () => {
    refused.add("no.example");
    expect(await visitApproved(username, "no.example", 443, false, "script")).toBe(false);
    expect(await visitApproved(username, "no.example", 443, false, "script")).toBe(false);
    expect(asked.map((d) => d.covered)).toEqual([false, false]);
  });
});
