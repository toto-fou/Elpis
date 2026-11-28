// SPDX-License-Identifier: MIT
/** apps/core/test/context/context-config-agreement.test.ts — the core reads the switch set and the spill-over floor the tool host reads, on every form both apps agree on. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { readJsonFile, windowBudget } from "@elpis/config";
import { AGREED, AGREEMENT_FILES, AGREEMENT_TOOLS } from "@elpis/config/test";
import { afterAll, expect, it } from "vitest";

import { ContextBudget } from "../../src/context/budget";
import { ContextConfig } from "../../src/context/config-contexte";

const DIR = mkdtempSync(path.join(tmpdir(), "context-config-agreement-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

it("the core's switch set and floor of each agreed file", () => {
  const read = AGREEMENT_FILES.map(([label, text], i) => {
    const file = path.join(DIR, `c${i}.json`);
    writeFileSync(file, text);
    const cfg = new ContextConfig(readJsonFile(file));
    const off = AGREEMENT_TOOLS.filter((n) => !cfg.toolEnabled(n));
    expect([...cfg.disabledTools()].filter((n) => AGREEMENT_TOOLS.includes(n)).sort(), label).toStrictEqual(
      [...off].sort(),
    );
    return [
      label,
      { off: [...off].sort(), cap: new ContextBudget(windowBudget(cfg.view)).emitCapMinTokens },
    ] as const;
  });
  expect(Object.fromEntries(read)).toStrictEqual(AGREED);
});
