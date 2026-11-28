// SPDX-License-Identifier: MIT
/** apps/core/test/encryption-key-no-leak.test.ts — the text of `app.encryption_key`, whatever its form in config.json, never appears in a log line, a schema fallback, the process settings, the restart detector, the console's configuration page or the audit diff of a console change. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  bootConfigFile,
  bootRaw,
  config,
  configFile,
  invalidateConfigCache,
  parseConfigFile,
  rechargerConfig,
  UNREADABLE,
} from "@elpis/config";
import { brancherJournal, cleFernetPresente, encrypt, EncryptionUnavailable } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { diffConfig } from "../src/audit-log/diff-config";
import { creerFamilleAdminConfig } from "../src/admin/routes-config";
import { digests, pending } from "../src/events/redemarrage";
import { configurerSecuriteDuCore } from "../src/securite";
import { appTest, journalMuet } from "./aides";

const MARKER = "kq7Zmarker4Xv9";
const DIGITS = "7319846250";
/** Forms of `app.encryption_key` that carry the marker, and what the schema reads. */
const FORMS: [string, unknown, "text" | "unreadable"][] = [
  ["text", MARKER, "text"],
  ["text with white space", ` ${MARKER}\n`, "text"],
  ["number-looking text", DIGITS, "text"],
  ["list", [MARKER], "unreadable"],
  ["nested list", [[MARKER], 1], "unreadable"],
  ["object", { k: MARKER }, "unreadable"],
  ["number", Number(DIGITS), "unreadable"],
];
const leaks = (text: string): boolean => text.includes(MARKER) || text.includes(DIGITS);

const root = mkdtempSync(join(tmpdir(), "elpis-key-no-leak-"));
const savedEnv = new Map(["APP_CONFIG_PATH", "APP_DB_PATH"].map((n) => [n, process.env[n]]));
const lines: string[] = [];
let admin: FastifyInstance;

beforeAll(async () => {
  process.env["APP_CONFIG_PATH"] = join(root, "config.json");
  process.env["APP_DB_PATH"] = join(root, "db", "app.db");
  writeFileSync(join(root, "config.json"), "{}");
  rechargerConfig();
  admin = await appTest({
    mode: "admin",
    familles: [creerFamilleAdminConfig({ journal: journalMuet })],
    gardes: {
      admin: () => undefined,
      staff: () => undefined,
      session: (req) => {
        req.utilisateur = { id: 1, username: "root" };
      },
    },
  });
});

afterAll(async () => {
  await admin.close();
  for (const [n, v] of savedEnv) {
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
  rechargerConfig();
  brancherJournal(null);
  rmSync(root, { recursive: true, force: true });
});

/** Every log line of every domain, captured from now on. */
function capture(): void {
  brancherJournal((domain) => {
    const note = (...args: unknown[]): void => {
      lines.push(
        `[${domain}] ${args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(" ")}`,
      );
    };
    return { debug: note, info: note, warn: note, error: note, fatal: note };
  });
}

function writeConfig(text: string): void {
  writeFileSync(join(root, "config.json"), text);
  invalidateConfigCache();
}

describe("app.encryption_key holding a marker: the marker is nowhere but in the key reader", () => {
  for (const [label, value, read] of FORMS) {
    it(label, async () => {
      lines.length = 0;
      const raw = { app: { encryption_key: value, upload_dir: "user_db/uploads" }, llama: { port: 8080 } };
      writeConfig(JSON.stringify(raw));
      capture();
      rechargerConfig();
      const parsed = parseConfigFile(raw);
      expect(parsed.file.app.encryption_key).toEqual(read === "text" ? value : UNREADABLE);
      expect(bootConfigFile().app.encryption_key).toEqual(parsed.file.app.encryption_key);
      void configFile().app.upload_dir;
      configurerSecuriteDuCore({});
      capture();
      void cleFernetPresente();
      try {
        void encrypt("x");
      } catch (e) {
        if (!(e instanceof EncryptionUnavailable)) throw e;
      }
      const reference = digests(bootRaw(), ["app.encryption_key"]);
      const changed = pending(
        { app: { encryption_key: [MARKER, "other"] } },
        ["app.encryption_key"],
        reference,
      );
      const page = await admin.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
      writeConfig(`{"app": {"encryption_key": ${JSON.stringify(value)}, "x": `);
      const unreadablePage = await admin.inject({ method: "GET", url: "/api/admin/config-file?type=main" });
      const diff = diffConfig({ app: {} }, raw);

      expect(page.statusCode).toBe(200);
      expect(unreadablePage.statusCode).toBe(200);
      const outputs: [string, string][] = [
        ["log lines", lines.join("\n")],
        ["schema fallbacks", JSON.stringify(parsed.fallbacks)],
        ["process settings (doctor's `config NAME`)", JSON.stringify(config)],
        ["restart detector", JSON.stringify([reference, changed])],
        ["console configuration page", page.body],
        ["console page of an unreadable file", unreadablePage.body],
        ["audit diff of a console change", JSON.stringify(diff)],
      ];
      for (const [where, text] of outputs) expect(leaks(text), where).toBe(false);
      expect(changed).toEqual(["app.encryption_key"]);
      if (read === "unreadable")
        expect(lines).toContain(
          "[config] config.json › app.encryption_key: expected text; restrictive value used",
        );
    });
  }
});
