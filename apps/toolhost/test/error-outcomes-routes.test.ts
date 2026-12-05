// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-routes.test.ts — what the editor's HTTP routes answer to a body or an agent answer of the wrong shape: the status and text of the failures that today's emulation raises. Real agent without a container; the rows pinned by the recorded vectors are named in the lot inventory. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { AgentClient } from "../src/files";
import { surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { trouverRuff } from "../src/files/outils";
import { creerFamilleFichiers } from "../src/files/famille";
import { schemaCorpsTailleTerminal } from "@elpis/contracts";
import { lireTaille } from "../src/terminal/control-frame-schema";
import { configTest, entetes, journalMuet } from "./aides";

let root = "";
let cleanup: () => void = () => undefined;
let restore: () => void = () => undefined;
let sandbox: BacTest;
let app: FastifyInstance;
let agent: AgentClient;

beforeEach(async () => {
  [root, cleanup] = dossierTemporaire("elpis-errors-routes-");
  sandbox = new BacTest(root, "alice");
  agent = new AgentClient(sandbox);
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  writeFileSync(path.join(root, "config.json"), "{}");
  restore = surchargerConfig({
    SANDBOX_DIR: path.join(root, "sb"),
    CONFIG_JSON_PATH: path.join(root, "config.json"),
  });
  const access = { racine: async () => sandbox.sandboxPath, agent: async () => agent };
  app = await creerAppToolhost({
    tc: configTest(),
    familles: [creerFamilleFichiers({ bac: access, rappel: RAPPEL_ABSENT, journal: journalMuet })],
    journal: journalMuet,
  });
});

afterEach(async () => {
  await app.close();
  restore();
  vi.unstubAllEnvs();
  await sandbox.arreter();
  cleanup();
});

async function post(url: string, body: unknown): Promise<{ status: number; text: string }> {
  const r = await app.inject({
    method: "POST",
    url,
    headers: { ...entetes(1, "alice"), "content-type": "application/json" },
    payload: JSON.stringify(body),
  });
  return { status: r.statusCode, text: r.body };
}

describe.skipIf(!PYTHON)("git routes: a body or an agent answer of the wrong shape", () => {
  it("a clone or init field that is not text is a 422 naming the field", async () => {
    const item = (field: string) =>
      JSON.stringify({
        detail: [
          { type: "invalid_type", loc: ["body", field], msg: "type invalide (texte attendu)", input: null },
        ],
      });
    expect(await post("/api/sandbox/git/clone", { url: 5 })).toEqual({ status: 422, text: item("url") });
    expect(await post("/api/sandbox/git/init", { user_name: 5 })).toEqual({
      status: 422,
      text: item("user_name"),
    });
  });

  it("an agent that answers a stat with the wrong number of entries is a plain 500", async () => {
    const stat = vi.spyOn(agent, "stat").mockResolvedValue([]);
    const r = await app.inject({
      method: "GET",
      url: "/api/sandbox/git/repos",
      headers: entetes(1, "alice"),
    });
    expect([r.statusCode, r.body]).toEqual([500, "Internal Server Error"]);
    expect(stat).toHaveBeenCalledWith([".git"], { passive: true });
  });
});

describe.skipIf(!PYTHON || trouverRuff() === null)("lint: a request field of the wrong type", () => {
  it("content or a file name that is not text is a 422 naming the field", async () => {
    for (const [body, field] of [
      [{ content: 5, filename: "a.py" }, "content"],
      [{ content: "x", filename: 5 }, "filename"],
    ] as const) {
      const r = await post("/api/sandbox/lint", body);
      expect([r.status, JSON.parse(r.text)]).toEqual([
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body", field], msg: "type invalide (texte attendu)", input: null },
          ],
        },
      ]);
    }
  });

  it("content with a lone surrogate is the 400 of an unreadable body", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/sandbox/lint",
      headers: { ...entetes(1, "alice"), "content-type": "application/json" },
      payload: '{"content": "\\ud800", "filename": "a.py"}',
    });
    expect([r.statusCode, JSON.parse(r.body)]).toEqual([400, { detail: "Corps JSON invalide." }]);
  });
});

describe.skipIf(!PYTHON)("upload precheck: a per-file size that is not an integer", () => {
  it("is a 422 naming the file's size; an integer size is counted", async () => {
    const precheck = async (size: unknown): Promise<[number, unknown]> => {
      const r = await post("/api/sandbox/upload-precheck", { files: [{ path: "a.txt", size }] });
      return [r.status, JSON.parse(r.text)];
    };
    expect(await precheck("x")).toEqual([
      422,
      {
        detail: [
          {
            type: "invalid_type",
            loc: ["body", "files", 0, "size"],
            msg: "type invalide (nombre attendu)",
            input: null,
          },
        ],
      },
    ]);
    expect((await precheck(0))[1]).toMatchObject({ detailed: true, needed_bytes: 0 });
    expect((await precheck(7))[1]).toMatchObject({ needed_bytes: 7 });
  });
});

describe("terminal size from a request body", () => {
  it("a missing field takes the default, a size below 1 is 1; text, a fraction, null or another type is refused by the schema", () => {
    expect(lireTaille({})).toEqual([24, 80]);
    expect(lireTaille({ rows: 30, cols: 90 })).toEqual([30, 90]);
    expect(lireTaille({ rows: 0, cols: -5 })).toEqual([1, 1]);
    for (const body of [{ rows: "30" }, { cols: 1.5 }, { rows: {} }, { cols: [] }, { rows: null }, 5])
      expect(schemaCorpsTailleTerminal.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });
});
