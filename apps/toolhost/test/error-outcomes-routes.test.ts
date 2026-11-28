// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-routes.test.ts — what the editor's HTTP routes answer to a body or an agent answer of the wrong shape: the status and text of the failures that today's emulation raises. Real agent without a container; the rows pinned by the recorded vectors are named in the lot inventory. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { AgentClient } from "@elpis/fichiers";
import { surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "@elpis/fichiers/test";
import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { trouverRuff } from "../src/files/outils";
import { creerFamilleFichiers } from "../src/files/famille";
import { lireTaille } from "../src/terminal/routes";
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
  it("a clone or init field that is not text is a plain 500", async () => {
    const expected = { status: 500, text: "Internal Server Error" };
    expect(await post("/api/sandbox/git/clone", { url: 5 })).toEqual(expected);
    expect(await post("/api/sandbox/git/init", { user_name: 5 })).toEqual(expected);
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
  it("content that is not text is reported in the error field; a file name that is not text is a 500", async () => {
    const r = await post("/api/sandbox/lint", { content: 5, filename: "a.py" });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({ diagnostics: [], error: "'int' object has no attribute 'encode'" });
    const s = await post("/api/sandbox/lint", { content: "x", filename: 5 });
    expect([s.status, s.text]).toEqual([500, "Internal Server Error"]);
  });

  it("content with a lone surrogate is reported in the error field", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/sandbox/lint",
      headers: { ...entetes(1, "alice"), "content-type": "application/json" },
      payload: '{"content": "\\ud800", "filename": "a.py"}',
    });
    expect(JSON.parse(r.body)).toEqual({
      diagnostics: [],
      error: "'utf-8' codec can't encode character: surrogates not allowed",
    });
  });
});

describe.skipIf(!PYTHON)("upload precheck: a per-file size that is not an integer", () => {
  it("counts that file as 0 bytes, like a missing size", async () => {
    const precheck = async (size: unknown): Promise<Record<string, unknown>> =>
      JSON.parse((await post("/api/sandbox/upload-precheck", { files: [{ path: "a.txt", size }] })).text);
    const bad = await precheck("x");
    expect(bad).toMatchObject({ detailed: true, needed_bytes: 0 });
    expect(await precheck(0)).toEqual(bad);
    expect(await precheck(7)).toMatchObject({ needed_bytes: 7 });
  });
});

describe("terminal size from a request body", () => {
  it("text that is not an integer is a 400, a missing field takes the default, a body that is no object is raised as is", () => {
    expect(lireTaille({})).toEqual([24, 80]);
    expect(lireTaille({ rows: "30", cols: " 90 " })).toEqual([30, 90]);
    expect(lireTaille({ rows: 0, cols: -5 })).toEqual([1, 1]);
    for (const body of [{ rows: "x" }, { cols: "1.5" }, { rows: {} }, { cols: [] }, { rows: null }]) {
      let e: unknown;
      try {
        lireTaille(body);
      } catch (x) {
        e = x;
      }
      expect([JSON.stringify(body), (e as { statusCode?: number }).statusCode, (e as Error).message]).toEqual(
        [JSON.stringify(body), 400, "rows/cols doivent être des entiers positifs"],
      );
    }
    expect(() => lireTaille({ rows: Number.POSITIVE_INFINITY })).toThrow(
      "cannot convert float infinity to integer",
    );
    expect(() => lireTaille(5)).toThrow("'int' object has no attribute 'get'");
  });
});
