// SPDX-License-Identifier: MIT
/** apps/toolhost/test/context-config-agreement.test.ts — the tool host reads the switch set and the spill-over floor the core reads, on every form both apps agree on. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { readJsonFile } from "@elpis/config";
import { AGREED, AGREEMENT_FILES, AGREEMENT_TOOLS } from "@elpis/config/test";
import { brancherSurchargesErreurs } from "@elpis/mcp-tools";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { afterAll, afterEach, expect, it, vi } from "vitest";

import { creerServeurNatif } from "../src/mcp/natives";
import { emitCapMinTokens } from "../src/mcp/shell/budget";
import { CallbackClient } from "../src/callback";
import { configTest, journalMuet } from "./aides";

const DIR = mkdtempSync(path.join(tmpdir(), "toolhost-context-config-agreement-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
  brancherSurchargesErreurs(null);
});

const TOOLS: ToolDefinition[] = AGREEMENT_TOOLS.map((nom) => ({
  nom,
  famille: "todo",
  definition: { name: nom, description: nom, inputSchema: { type: "object", properties: {} } },
  signature: {},
  traiter: () => ({ ok: true }),
}));
const rappel = new CallbackClient({ appUrl: "http://127.0.0.1:1", jeton: "t", journal: journalMuet });

it("the tool host's switch set and floor of each agreed file", () => {
  const read = AGREEMENT_FILES.map(([label, text], i) => {
    const file = path.join(DIR, `c${i}.json`);
    writeFileSync(file, text);
    vi.stubEnv("APP_CONTEXT_CONFIG", file);
    const { serveur } = creerServeurNatif(
      {
        tc: configTest(),
        fabriques: { todo: () => ({ famille: "todo", outils: TOOLS }) },
        rappel,
        journal: journalMuet,
      },
      ["todo"],
    );
    const requete = {} as Parameters<typeof serveur.appelable>[1];
    const off = AGREEMENT_TOOLS.filter((n) => !serveur.appelable(n, requete)).sort();
    return [label, { off, cap: emitCapMinTokens(readJsonFile(file)) }] as const;
  });
  expect(Object.fromEntries(read)).toStrictEqual(AGREED);
});
