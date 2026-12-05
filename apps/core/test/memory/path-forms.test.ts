// SPDX-License-Identifier: MIT
/** apps/core/test/memory/path-forms.test.ts — where an account's memory files are, and what the memory routes do with files they cannot read or remove (a link that loops is no file there, a folder in a file's place). */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolvePaths } from "../../src/memory";
import { journalPath } from "../../src/memory/journal";
import { creerFamilleMemoire, lignesAudit } from "../../src/memory/routes";
import { appTest } from "../aides";

describe("resolvePaths: account, scope and root → MEMORY.md and USER.md", () => {
  const rows: [string | null, string, string, [string, string]][] = [
    ["bob", "", "/s", ["/s/bob/memory/MEMORY.md", "/s/bob/memory/USER.md"]],
    ["bob", "chat", "/s/", ["/s/bob/memory/MEMORY.md", "/s/bob/memory/USER.md"]],
    ["../x", "user", "/s", ["/s/x/memory/MEMORY.md", "/s/x/memory/USER.md"]],
    [null, "", "/s", ["/s/guest/memory/MEMORY.md", "/s/guest/memory/USER.md"]],
    ["bob", "projet", "/s", ["/s/bob/memory/scopes/{hash}/MEMORY.md", "/s/bob/memory/USER.md"]],
    ["bob", "", "", ["bob/memory/MEMORY.md", "bob/memory/USER.md"]],
    ["bob", "", "rel/dir", ["rel/dir/bob/memory/MEMORY.md", "rel/dir/bob/memory/USER.md"]],
    ["bob", "", "/s/./t", ["/s/t/bob/memory/MEMORY.md", "/s/t/bob/memory/USER.md"]],
    ["bob", "", "//s", ["/s/bob/memory/MEMORY.md", "/s/bob/memory/USER.md"]],
    ["bob", "", "/s/a/../b", ["/s/b/bob/memory/MEMORY.md", "/s/b/bob/memory/USER.md"]],
  ];
  it.each(rows)("%j, %j, %j → %j", (user, scope, root, expected) => {
    const hash = "0046db513f04";
    expect(resolvePaths(user, scope, root)).toEqual(expected.map((p) => p.replace("{hash}", hash)));
  });

  it("journal file of a memory folder", () => {
    expect(["/m/bob/memory", "/m/", ""].map(journalPath)).toEqual([
      "/m/bob/memory/.journal.jsonl",
      "/m/.journal.jsonl",
      ".journal.jsonl",
    ]);
  });
});

describe("memory routes on files they cannot read or remove", () => {
  let T = "";
  let t: BaseDeTest;
  let app: FastifyInstance;
  let restore: () => void = () => undefined;
  const memory = (...parts: string[]): string => path.join(T, "m", "bob", "memory", ...parts);
  const back = (s: string): string => s.replaceAll(T, "{T}");

  beforeAll(async () => {
    T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-memory-paths-")));
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
      ["bob", "s", "h", 0, 0],
    );
    restore = surchargerConfig({
      MEMORY_DIR: path.join(T, "m"),
      SANDBOX_DIR: path.join(T, "sb"),
      CONFIG_JSON_PATH: path.join(T, "absent.json"),
    });
    reinitialiserCaches();
    app = await appTest({
      familles: [creerFamilleMemoire({ base: t.base })],
      gardes: {
        session: (req) => {
          req.utilisateur = { id: 1, username: "bob" };
          return Promise.resolve();
        },
      },
    });
    mkdirSync(memory(), { recursive: true });
  });

  afterAll(async () => {
    restore();
    reinitialiserCaches();
    await app.close();
    await t.fermer();
    rmSync(T, { recursive: true, force: true });
  });

  it("an audit file that is a link that loops reads as no line", async () => {
    symlinkSync("loop.jsonl", path.join(T, "loop.jsonl"));
    expect(await lignesAudit(path.join(T, "loop.jsonl"), 10)).toEqual([]);
  });

  it("state: a USER.md that is a link that loops is shown absent", async () => {
    symlinkSync("USER.md", memory("USER.md"));
    try {
      const reply = await app.inject({ method: "GET", url: "/api/memory/state" });
      const body = reply.json<{ user_md: { exists: boolean } }>();
      expect([reply.statusCode, body.user_md.exists]).toEqual([200, false]);
    } finally {
      rmSync(memory("USER.md"));
    }
  });

  it("state: a MEMORY.md that links to itself is shown absent; a scope whose folder or MEMORY.md loops is left out", async () => {
    symlinkSync("MEMORY.md", memory("MEMORY.md"));
    mkdirSync(memory("scopes", "aaaa"), { recursive: true });
    writeFileSync(memory("scopes", "aaaa", "MEMORY.md"), "note");
    mkdirSync(memory("scopes", "bbbb"));
    symlinkSync("MEMORY.md", memory("scopes", "bbbb", "MEMORY.md"));
    symlinkSync("cccc", memory("scopes", "cccc"));
    try {
      const reply = await app.inject({ method: "GET", url: "/api/memory/state" });
      const body = reply.json<{ memory_md: { exists: boolean }; scopes: { scope_hash: string }[] }>();
      expect([reply.statusCode, body.memory_md.exists, body.scopes.map((s) => s.scope_hash)]).toEqual([
        200,
        false,
        ["aaaa"],
      ]);
    } finally {
      rmSync(memory("MEMORY.md"));
      rmSync(memory("scopes"), { recursive: true });
    }
  });

  it("reset: a USER.md that is a link that loops is taken for no file", async () => {
    symlinkSync("USER.md", memory("USER.md"));
    try {
      const reply = await app.inject({ method: "DELETE", url: "/api/memory/state" });
      expect([reply.statusCode, reply.json()]).toEqual([200, { ok: true, removed: [], errors: [] }]);
    } finally {
      rmSync(memory("USER.md"));
    }
  });

  it("reset: a folder in place of the audit file and of the journal is reported by name", async () => {
    writeFileSync(memory("USER.md"), "note");
    mkdirSync(memory(".audit.jsonl"));
    mkdirSync(memory(".journal.jsonl"));
    const reply = await app.inject({ method: "DELETE", url: "/api/memory/state" });
    expect([reply.statusCode, back(reply.body)]).toEqual([
      200,
      JSON.stringify({
        ok: false,
        removed: ["USER.md"],
        errors: [".audit.jsonl: suppression impossible", ".journal.jsonl: suppression impossible"],
      }),
    ]);
  });
});
