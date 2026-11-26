// SPDX-License-Identifier: MIT
/** apps/core/test/cli/securite-coupure-sessions.test.ts — la coupure globale des sessions ne baisse jamais global_min_ts et ne touche pas au reste de config.json. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { fermerToutesSessions } from "../../src/ops/restauration";

describe("config.json : coupure globale des sessions", () => {
  const dossier = mkdtempSync(join(tmpdir(), "elpis-coupure-sessions-"));
  afterAll(() => rmSync(dossier, { recursive: true, force: true }));
  const chemin = join(dossier, "config.json");
  const ecrire = (cfg: unknown): void => writeFileSync(chemin, JSON.stringify(cfg));
  const lire = (): Record<string, unknown> =>
    JSON.parse(readFileSync(chemin, "utf-8")) as Record<string, unknown>;

  it("toutes les sessions coupées : global_min_ts porté à l'heure dite sans toucher au reste, jamais abaissé, fichier créé s'il manque, JSON illisible refusé", async () => {
    ecrire({ llama: { url: "http://x" }, security: { session: { max_age_sec: 3600 } } });
    await fermerToutesSessions(chemin, 1_800_000_000.5);
    expect(lire()).toEqual({
      llama: { url: "http://x" },
      security: { session: { max_age_sec: 3600, global_min_ts: 1_800_000_000.5 } },
    });
    await fermerToutesSessions(chemin, 1_700_000_000);
    expect(lire()).toMatchObject({ security: { session: { global_min_ts: 1_800_000_000.5 } } });
    rmSync(chemin);
    await fermerToutesSessions(chemin, 1_800_000_000);
    expect(lire()).toEqual({ security: { session: { global_min_ts: 1_800_000_000 } } });
    writeFileSync(chemin, "{ cassé");
    await expect(fermerToutesSessions(chemin, 1_900_000_000)).rejects.toThrow();
    expect(readFileSync(chemin, "utf-8")).toBe("{ cassé");
  });
});
