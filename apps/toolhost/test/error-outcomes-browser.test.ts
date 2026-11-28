// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-browser.test.ts — what pw_session sends and answers when the viewport text does not parse or the service lists a session of the wrong shape. Fake browser service. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { familleBrowser } from "../src/mcp/browser";
import { journalMuet } from "./aides";
import { FauxNavigateur, SITE } from "./faux-navigateur";

const folder = mkdtempSync(path.join(tmpdir(), "elpis-errors-browser-"));
let fake: FauxNavigateur;
const opened: ConnexionEnMemoire[] = [];

beforeAll(async () => {
  fake = await FauxNavigateur.demarrer();
});

afterEach(async () => {
  for (const c of opened.splice(0)) await c.fermer();
  vi.unstubAllEnvs();
  fake.reinitialiser();
});

afterAll(async () => {
  FauxNavigateur.debrancher();
  await fake.arreter();
  rmSync(folder, { recursive: true, force: true });
});

interface Caller {
  call: (tool: string, args: Dict, meta: Dict) => Promise<Dict>;
}

async function makeClient(): Promise<Caller> {
  fake.brancher();
  vi.stubEnv("PW_OWNERS_DIR", path.join(folder, "owners"));
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  server.enregistrerFamille("browser", familleBrowser({ journal: journalMuet }).outils);
  const connection = await ouvrirEnMemoire(server);
  opened.push(connection);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(connection.transport);
  return {
    call: async (tool, args, meta) =>
      (await c.callTool({ name: tool, arguments: args, _meta: meta })) as Dict,
  };
}

function result(r: Dict): Dict {
  const sc = r["structuredContent"] as Dict | undefined;
  if (sc?.["result"]) return sc["result"] as Dict;
  return JSON.parse(((r["content"] as Dict[])[0] as Dict)["text"] as string) as Dict;
}

const starts = (): Dict[] =>
  fake.vues.filter((v) => v.chemin === "/start").map((v) => JSON.parse(v.corps) as Dict);

describe("pw_session start: the viewport text", () => {
  it("a WxH text becomes a size; text that does not read as two integers sends no viewport", async () => {
    const b = await makeClient();
    for (const viewport of ["800x600", "800X600", " 800 x 600 ", "abc", "8x6x", "x", "800", "1.5x2", ""])
      await b.call("pw_session", { action: "start", url: `${SITE}/`, viewport }, { username: "bob" });
    expect(starts().map((s) => s["viewport"] ?? null)).toEqual([
      { width: 800, height: 600 },
      { width: 800, height: 600 },
      { width: 800, height: 600 },
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("pw_session list with a url filter", () => {
  it("keeps the sessions whose url or origin holds the filter, case-insensitively", async () => {
    const b = await makeClient();
    const r = result(
      await b.call("pw_session", { action: "list", url_filter: "PRODUITS" }, { username: "bob" }),
    );
    expect((r["sessions"] as Dict[]).length).toBe(1);
    expect(r["filtered_count"]).toBe(1);
  });

  it("a listed session that is not an object fails the call with the engine's text for an unexpected failure", async () => {
    const b = await makeClient();
    fake.imposees.set("GET /sessions", [[200, { sessions: [5] }]]);
    const r = await b.call("pw_session", { action: "list", url_filter: "x" }, { username: "bob" });
    expect(r["isError"]).toBe(true);
    expect(((r["content"] as Dict[])[0] as Dict)["text"]).toBe(
      "Error calling tool 'pw_session': 'int' object has no attribute 'get'",
    );
  });
});
