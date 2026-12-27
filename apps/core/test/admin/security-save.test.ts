// SPDX-License-Identifier: MIT
/** apps/core/test/admin/security-save.test.ts — saving the HTTPS, listen and session settings: the decisions read the typed settings, the file keeps every key the console does not write. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createUser, dependancesParDefaut } from "@elpis/auth";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { HttpError } from "@elpis/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { validerMotDePasse } from "../../src/accounts/aides";

import { createAdminSecurityFamily } from "../../src/admin/routes-security";
import { appTest, journalMuet } from "../aides";

let dir: string;
let restore: () => void;
let db: BaseDeTest;
let app: FastifyInstance;
let admin: number;
const file = (): string => path.join(dir, "config.json");
const saved = (): Record<string, unknown> =>
  JSON.parse(readFileSync(file(), "utf-8")) as Record<string, unknown>;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-security-save-"));
  restore = overrideConfig({ CONFIG_JSON_PATH: file() });
  db = ouvrirBaseDeTest("sqlite");
  await initDb(db.base);
  admin = await createUser(db.base, "alice", "mdp-alice-1", { isAdmin: 1 });
  app = await appTest({
    mode: "admin",
    familles: [
      createAdminSecurityFamily({
        base: db.base,
        auth: dependancesParDefaut(db.base),
        journal: journalMuet,
        revoquer: async () => null,
        diffuser: async () => true,
        cycleVie: { redemarrerMain: async () => false, programmerRechargement: () => undefined },
        sonderPort: async () => true,
      }),
    ],
    gardes: {
      admin: (req) => {
        req.utilisateur = { id: admin, username: "alice" };
      },
      staff: () => undefined,
    },
  });
});
afterAll(async () => {
  await app.close();
  restore();
  await db.fermer();
  rmSync(dir, { recursive: true, force: true });
});

async function post(url: string, body: unknown, config: unknown): Promise<number> {
  writeFileSync(file(), JSON.stringify(config));
  invalidateConfigCache();
  const r = await app.inject({
    method: "POST",
    url,
    headers: { "content-type": "application/json", host: "testserver" },
    payload: JSON.stringify(body),
  });
  return r.statusCode;
}

describe("listen change: refused while HTTPS is on, as the settings read", () => {
  it("each stored form of security.https.enabled", async () => {
    const forms: [unknown, number][] = [
      [true, 409],
      [false, 200],
      ["false", 409],
      ["true", 409],
      ["yes", 409],
      ["oui", 409],
      [1, 409],
      [0, 200],
      [null, 200],
      ["x", 409],
      [[], 409],
    ];
    const got: number[] = [];
    for (const [form] of forms)
      got.push(
        await post(
          "/api/admin/security/listen",
          { listen: "lan" },
          { security: { https: { enabled: form } } },
        ),
      );
    expect(got).toEqual(forms.map(([, status]) => status));
  });
});

describe("HTTPS switch off: a session cookie that is SameSite=None goes back to lax", () => {
  it("None in any case or with spaces; other forms are left", async () => {
    const forms: [unknown, unknown][] = [
      ["none", "lax"],
      ["None", "lax"],
      [" NONE ", "lax"],
      ["strict", "strict"],
      ["x", "x"],
      [5, 5],
    ];
    const got: unknown[] = [];
    for (const [form] of forms) {
      const status = await post(
        "/api/admin/security/https",
        { enabled: false },
        { security: { https: { enabled: true }, session: { same_site: form } } },
      );
      expect(status).toBe(200);
      got.push((saved()["security"] as { session: { same_site: unknown } }).session.same_site);
    }
    expect(got).toEqual(forms.map(([, kept]) => kept));
  });

  it("keys the console does not write stay as stored, a leftover rag_port included", async () => {
    await post(
      "/api/admin/security/https",
      { enabled: true },
      {
        other: { a: [1, "2"] },
        security: { foo: 1, https: { rag_port: 9, extra: "k" }, session: { cookie_name: "c", unknown: [] } },
      },
    );
    expect(saved()).toEqual({
      other: { a: [1, "2"] },
      security: {
        foo: 1,
        https: {
          rag_port: 9,
          extra: "k",
          enabled: true,
          main_port: 443,
          admin_port: 8443,
          preview_port: 8444,
        },
        session: { cookie_name: "c", unknown: [], https_only: true },
      },
    });
  });
});

describe("session revocation: only global_min_ts is written", () => {
  it("every other key stays as stored", async () => {
    await post(
      "/api/admin/security/sessions/revoke-all",
      {},
      { x: 1, security: { session: { idle_timeout_sec: "x", n: null } } },
    );
    const session = (saved()["security"] as { session: Record<string, unknown> }).session;
    expect(Object.keys(session).sort()).toEqual(["global_min_ts", "idle_timeout_sec", "n"]);
    expect([session["idle_timeout_sec"], session["n"], saved()["x"]]).toEqual(["x", null, 1]);
  });
});

describe("password policy: a cleared field no longer breaks every password request", () => {
  it("min_length stored as an empty text, require_* stored as words", () => {
    const check = (password: string, policy: unknown): number => {
      try {
        validerMotDePasse(password, { security: { password_policy: policy } });
        return 200;
      } catch (e) {
        return e instanceof HttpError ? e.statusCode : 500;
      }
    };
    expect(check("a", { min_length: "" })).toBe(200);
    expect(check("a", { min_length: null })).toBe(200);
    expect(check("a", { require_uppercase: "false" })).toBe(200);
    expect(check("abc", { min_length: "4" })).toBe(400);
    expect(check("abc", { min_length: "x" })).toBe(400);
    expect(check("abcdefghijkl", { min_length: "x", require_numbers: "x" })).toBe(400);
    expect(check("Abcdefghijk1", { min_length: "x", require_numbers: "x", require_special: "x" })).toBe(400);
    expect(
      check("Abcdefghij1!", {
        min_length: "x",
        require_numbers: "x",
        require_special: "x",
        require_uppercase: "x",
        require_lowercase: "x",
      }),
    ).toBe(200);
  });
});
