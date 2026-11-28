// SPDX-License-Identifier: MIT
/** apps/core/test/admin/config-secret-handling.test.ts — secrets of config.json through the configuration routes: conflict replies, lists, sections, a file that does not parse. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { plant, SECRETS_MASQUES } from "../../src/admin/config";
import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { appTest, journalMuet } from "../aides";

/** Every marker starts with this text: a body that contains it carries a secret. */
const MARK = "marker-";

/** Every secret path holds a distinct marker; a client token maps to a marker too. */
function fileWithSecrets(): Dict {
  const cfg: Dict = { rag: { embed: { model: "m1" } }, metrics: { scrape_token: "shown" } };
  SECRETS_MASQUES.forEach((c, i) => plant(cfg, [...c], `${MARK}${i}`));
  plant(cfg, ["mcp", "local_client_tokens"], { [`${MARK}client`]: `${MARK}mapping` });
  return cfg;
}

describe("secrets of config.json through the configuration routes", () => {
  let app: FastifyInstance;
  let folder: string;
  let file: string;
  let restore: () => void;

  const write = (cfg: Dict | string): void => {
    writeFileSync(file, typeof cfg === "string" ? cfg : JSON.stringify(cfg));
    invalidateConfigCache();
  };
  const disk = (): string => readFileSync(file, "utf8");
  const patch = (changes: Dict[], force?: boolean) =>
    app.inject({
      method: "PATCH",
      url: "/api/admin/config",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(force ? { changes, force } : { changes }),
    });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-config-secrets-"));
    file = join(folder, "config.json");
    restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    app = await appTest({
      mode: "admin",
      familles: [creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} })],
      gardes: {
        admin: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
        staff: () => undefined,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    restore();
    invalidateConfigCache();
    rmSync(folder, { recursive: true, force: true });
  });

  describe("conflict replies", () => {
    it("a conflict reply masks secrets, at a secret's path and at each of its parents", async () => {
      const paths = new Set<string>();
      for (const c of SECRETS_MASQUES) for (let n = 1; n <= c.length; n++) paths.add(c.slice(0, n).join("."));
      for (const path of paths) {
        for (const guard of [{ from: "stale" }, { from_absent: true }]) {
          write(fileWithSecrets());
          const before = disk();
          const r = await patch([{ path, ...guard, to: "x" }]);
          expect(r.body, `${path} ${JSON.stringify(guard)}`).not.toContain(MARK);
          if (r.statusCode !== 200) expect(disk(), path).toBe(before);
        }
      }
    });

    it("a change below a secret is answered without the value stored there", async () => {
      write(fileWithSecrets());
      const r = await patch([{ path: `mcp.local_client_tokens.${MARK}client`, from: "stale", to: "x" }]);
      expect([r.statusCode, r.body.includes(`${MARK}mapping`)]).toEqual([409, false]);
    });
  });
});
