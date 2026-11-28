// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/http-harness.ts — the composed main and console apps over a test database, signed sessions, and one request helper that reduces a reply to its status and detail. */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut, signerSession } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { configView, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerChiffrement, configurerCoffre, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance } from "fastify";

import { composer } from "../../src/composition";
import { appTest, journalMuet } from "../aides";

const SECRET = "test-session-secret-0123456789abcdef";
export const T0 = 1_800_000_000;

/** Accounts created in every harness: name, password, admin level. */
const ACCOUNTS = [
  ["admin", "Admin-pass-1", 1],
  ["alice", "Alice-pass-1", 0],
  ["bob", "Bob-pass-1", 0],
  ["carol", "Carol-pass-1", 0],
] as const;
export type AccountName = (typeof ACCOUNTS)[number][0];

export interface Harness {
  readonly t: BaseDeTest;
  readonly main: FastifyInstance;
  readonly console: FastifyInstance;
  readonly root: string;
  readonly configPath: string;
  readonly ids: Readonly<Record<AccountName, number>>;
  close(): Promise<void>;
}

export async function openHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "elpis-accounts-http-"));
  const root = join(dir, "root");
  const configPath = join(dir, "config.json");
  mkdirSync(root);
  writeFileSync(configPath, "{}");
  const auditBefore = process.env["ELPIS_AUDIT_DIR"];
  process.env["ELPIS_AUDIT_DIR"] = join(dir, "audit");
  oublierConfigurationAudit();
  const restore = surchargerConfig({
    CONFIG_JSON_PATH: configPath,
    SANDBOX_DIR: join(dir, "sb"),
    SKINS_DIR: join(dir, "user_skins"),
  });
  invalidateConfigCache();
  configurerChiffrement({
    cleEnv: randomBytes(32).toString("base64"),
    fichierCle: join(dir, ".encryption_key"),
  });
  configurerCoffre({
    cleEnv: randomBytes(32).toString("base64"),
    systeme: join(dir, "absente.key"),
    repli: join(dir, ".vault.key"),
  });
  const t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  const ids = {} as Record<AccountName, number>;
  for (const [name, password, admin] of ACCOUNTS)
    ids[name] = await createUser(t.base, name, password, { isAdmin: admin, maintenant: T0 });
  const dep: DependancesAuth & DependancesJetons = {
    ...dependancesParDefaut(t.base),
    config: () => configView(),
    attributsCookie: () => ({
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      max_age: 86400,
    }),
    secret: () => SECRET,
    jetonService: () => "",
    maintenant: () => T0,
  };
  const main = await appTest({ ...(await composer("main", t.base, journalMuet, dep, root)) });
  const console_ = await appTest({
    ...(await composer("admin", t.base, journalMuet, dep, root)),
    mode: "admin",
  });
  return {
    t,
    main,
    console: console_,
    root,
    configPath,
    ids,
    async close() {
      try {
        await main.close();
        await console_.close();
        await t.fermer();
      } finally {
        restore();
        invalidateConfigCache();
        if (auditBefore === undefined) delete process.env["ELPIS_AUDIT_DIR"];
        else process.env["ELPIS_AUDIT_DIR"] = auditBefore;
        oublierConfigurationAudit();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export interface Call {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly url: string;
  /** JSON text, raw bytes, or nothing. */
  readonly body?: string | Buffer;
  readonly contentType?: string;
  readonly as?: AccountName;
}

export interface Outcome {
  readonly status: number;
  readonly json: unknown;
  readonly text: string;
}

export async function call(h: Harness, app: FastifyInstance, c: Call): Promise<Outcome> {
  const headers: Record<string, string> = { host: "lan.test:8000" };
  if (c.as !== undefined)
    headers["cookie"] =
      `mcpwebui_session=${signerSession({ user_id: h.ids[c.as], _login_ts: T0 }, SECRET, T0)}`;
  if (c.body !== undefined) headers["content-type"] = c.contentType ?? "application/json";
  const r = await app.inject({
    method: c.method,
    url: c.url,
    headers,
    ...(c.body === undefined ? {} : { payload: c.body }),
  });
  let json: unknown = null;
  try {
    json = JSON.parse(r.body) as unknown;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  return { status: r.statusCode, json, text: r.body };
}

/** A reply reduced for a table: an error's text, or each 422 item as `type loc msg`; a success as `ok`. */
export function summary(o: Outcome): [number, unknown] {
  if (o.status < 300) return [o.status, "ok"];
  const detail = (o.json as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return [o.status, detail];
  if (Array.isArray(detail))
    return [
      o.status,
      detail.map((i: { type?: unknown; loc?: unknown; msg?: unknown }) =>
        [i.type, Array.isArray(i.loc) ? i.loc.join(".") : i.loc, i.msg].join(" "),
      ),
    ];
  return [o.status, o.text.slice(0, 80)];
}

/** The body forms every JSON route meets: nothing, JSON that is not an object, unreadable bytes. */
export const BODY_FORMS: Readonly<Record<string, string | Buffer>> = {
  empty: "",
  null: "null",
  list: "[]",
  text: '"x"',
  invalid: "{",
  nan: '{"a": NaN}',
  surrogate: '{"a": "\\ud800"}',
  utf16: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("{}", "utf16le")]),
  notUtf8: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
};
