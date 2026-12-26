// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/pages.test.ts — the pages of a document and of a workbook, drawn by the real engine. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { AgentClient } from "../../../src/files";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "../../files/aides";
import { creerAppToolhost } from "../../../src/app";
import { NO_CALLBACK } from "../../../src/files/common";
import { engine } from "../../../src/office/engine/pool";
import { officeRoutes } from "../../../src/office/previews/routes";
import { configTest, entetes, journalMuet } from "../../aides";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const V: any = JSON.parse(
  readFileSync(new URL("../../vecteurs/toolhost_office.json", import.meta.url), "utf-8"),
);

describe.skipIf(!PYTHON)("pages drawn by the engine", () => {
  let folder = "";
  let cleanUp = (): void => undefined;
  let sandbox: BacTest;
  let restore = (): void => undefined;

  beforeAll(async () => {
    [folder, cleanUp] = dossierTemporaire("elpis-office-lo-");
    sandbox = new BacTest(folder, "alice");
    mkdirSync(path.join(sandbox.sandboxPath, "docs"), { recursive: true });
    writeFileSync(path.join(sandbox.sandboxPath, "docs", "vrai.docx"), Buffer.from(V.docx[0].b64, "base64"));
    writeFileSync(
      path.join(sandbox.sandboxPath, "docs", "classeur.xlsx"),
      Buffer.from(V.classeurs.find((c: { nom: string }) => c.nom === "complet").b64, "base64"),
    );
    await sandbox.startAgent(false);
    process.env["APP_OFFICE_CACHE_DIR"] = path.join(folder, "cache");
    restore = overrideConfig({ CONFIG_JSON_PATH: path.join(folder, "config.json") });
    invalidateConfigCache();
  });

  afterAll(async () => {
    engine.close();
    restore();
    delete process.env["APP_OFFICE_CACHE_DIR"];
    await sandbox.arreter();
    cleanUp();
  });

  it("a document, and a workbook shown as pages", async () => {
    const agent = new AgentClient(sandbox);
    const app = await creerAppToolhost({
      tc: configTest(),
      familles: [
        {
          nom: "office",
          routes: officeRoutes({
            bac: { racine: async () => sandbox.sandboxPath, agent: async () => agent },
            rappel: NO_CALLBACK,
            journal: journalMuet,
          }),
        },
      ],
      journal: journalMuet,
    });
    try {
      for (const [filePath, view] of [
        ["docs/vrai.docx", undefined],
        ["docs/classeur.xlsx", "pages"],
      ] as const) {
        const r = await app.inject({
          method: "POST",
          url: "/api/sandbox/office/prepare",
          headers: { ...entetes(7, "alice"), "content-type": "application/json" },
          payload: JSON.stringify({ path: filePath, ...(view ? { view } : {}) }),
        });
        expect(r.statusCode, r.body).toBe(200);
        const pages = (r.json() as Dict)["pages"] as Dict;
        expect(Number(pages["count"])).toBeGreaterThanOrEqual(1);
        const pdf = await app.inject({
          method: "GET",
          url: String(pages["url"]),
          headers: entetes(7, "alice"),
        });
        expect(pdf.statusCode).toBe(200);
        expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
      }
    } finally {
      await app.close();
    }
  }, 180_000);
});
