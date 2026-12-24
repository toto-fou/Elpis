// SPDX-License-Identifier: MIT
/** apps/core/test/cli/launcher-config-forms.test.ts — what the launcher questions answer when config.json is absent, a looping or dead link, a folder, or readable. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { configPaths, listenAddress, writeFolders, httpsActive } from "../../src/cli/launcher";

let R = "";

beforeEach(() => {
  R = mkdtempSync(join(tmpdir(), "elpis-launcher-forms-"));
});

afterEach(() => {
  rmSync(R, { recursive: true, force: true });
});

describe("launcher questions: config.json form → answers", () => {
  it("listen address, HTTPS, folders written, config paths", () => {
    const forms: [string, (p: string) => void][] = [
      ["absent", () => undefined],
      ["looping link", (p) => symlinkSync(p, p)],
      ["dead link", (p) => symlinkSync(join(R, "absent.json"), p)],
      ["folder", (p) => mkdirSync(p)],
      ["listen lan", (p) => writeFileSync(p, '{"security": {"listen": "lan"}}')],
      [
        "no listen key",
        (p) => writeFileSync(p, '{"backup": {"remote": {"connector": "mounted", "dest_path": "/m"}}}'),
      ],
    ];
    const rows = forms.map(([name, make]) => {
      const p = join(R, `${name.replaceAll(" ", "-")}.json`);
      make(p);
      const s = { env: { APP_CONFIG_PATH: p } };
      return [name, listenAddress(s), httpsActive(s), writeFolders(s), configPaths(s).replaceAll(R, "<R>")];
    });
    expect(rows).toEqual([
      ["absent", "127.0.0.1", false, "", ""],
      ["looping link", "127.0.0.1", false, "", ""],
      ["dead link", "127.0.0.1", false, "", ""],
      ["folder", "127.0.0.1", false, "", ""],
      ["listen lan", "0.0.0.0", false, "", ""],
      ["no listen key", "0.0.0.0", false, "main admin\t/m", "backup.remote.dest_path\t/m"],
    ]);
  });
});
