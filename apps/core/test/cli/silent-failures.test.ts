// SPDX-License-Identifier: MIT
/** apps/core/test/cli/silent-failures.test.ts — the launcher keeps its safe defaults for an unreadable config.json and says so on stderr. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listenAddress, httpsActive, backupOverSsh } from "../../src/cli/launcher";

const warns: string[] = [];
let dossier = "";

beforeEach(() => {
  warns.length = 0;
  dossier = mkdtempSync(join(tmpdir(), "silent-cli-"));
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (...a) => warns.push(a.join(" ")),
    error: () => undefined,
  }));
});
afterEach(() => {
  brancherJournal(null);
  rmSync(dossier, { recursive: true, force: true });
});

describe("launcher settings", () => {
  it("a corrupt config.json keeps the loopback defaults and is reported", () => {
    const chemin = join(dossier, "config.json");
    writeFileSync(chemin, "{not json");
    const s = { env: { APP_CONFIG_PATH: chemin } };
    expect(listenAddress(s)).toBe("127.0.0.1");
    expect(httpsActive(s)).toBe(false);
    expect(warns.join("\n")).toContain("[launcher] read listen setting");
  });

  it("a missing config.json is the normal first-run case: defaults without a warning", () => {
    const s = { env: { APP_CONFIG_PATH: join(dossier, "absent.json") } };
    expect(listenAddress(s)).toBe("127.0.0.1");
    expect(warns).toEqual([]);
  });
});

describe("a switch written in another form than a boolean, 0, 1 or a boolean word", () => {
  /** Answer of `question` for a config.json holding `file`, and whether a warning named `key` without the value. */
  function read(
    file: unknown,
    key: string,
    question: (s: Parameters<typeof httpsActive>[0]) => unknown,
  ): string {
    const configPath = join(dossier, "config.json");
    writeFileSync(configPath, JSON.stringify(file));
    warns.length = 0;
    const answer = question({ env: { APP_CONFIG_PATH: configPath } });
    const named = warns.filter((w) => w.includes(`config.json › ${key}`));
    if (named.some((w) => w.includes("maybe"))) return "value written in the warning";
    return `${String(answer)}${named.length ? " traced" : ""}`;
  }

  it("HTTPS: an odd form reads as on (the closed side) with one warning naming the key, never the value", () => {
    const forms: [string, unknown][] = [
      ["absent", undefined],
      ["null", null],
      ["false", false],
      ["0", 0],
      ["true", true],
      ["1", 1],
      ['"yes"', "yes"],
      ['""', ""],
      ["[]", []],
      ["{}", {}],
      ['"maybe"', "maybe"],
      ['"false"', "false"],
      ["2", 2],
    ];
    const rows = forms.map(
      ([label, v]) =>
        `${label} -> ${read({ security: { https: { enabled: v } } }, "security.https.enabled", httpsActive)}`,
    );
    expect(rows).toEqual([
      "absent -> false",
      "null -> false",
      "false -> false",
      "0 -> false",
      "true -> true",
      "1 -> true",
      '"yes" -> true',
      '"" -> true traced',
      "[] -> true traced",
      "{} -> true traced",
      '"maybe" -> true traced',
      '"false" -> true traced',
      "2 -> true traced",
    ]);
    expect(
      read({ security: { https: { enabled: [] } } }, "security.https.enabled", (s) => listenAddress(s)),
    ).toBe("127.0.0.1 traced");
  });

  it("remote backup: an odd form reads as off (the closed side) with one warning naming the key, never the value", () => {
    const forms: [string, unknown][] = [
      ["absent", undefined],
      ["null", null],
      ["false", false],
      ["0", 0],
      ['"non"', "non"],
      ["true", true],
      ["1", 1],
      ['"oui"', "oui"],
      ['"maybe"', "maybe"],
      ["2", 2],
      ['""', ""],
      ["[]", []],
      ["{}", {}],
    ];
    const rows = forms.map(
      ([label, v]) =>
        `${label} -> ${read({ backup: { remote: { enabled: v } } }, "backup.remote.enabled", backupOverSsh)}`,
    );
    expect(rows).toEqual([
      "absent -> false",
      "null -> false",
      "false -> false",
      "0 -> false",
      '"non" -> false',
      "true -> true",
      "1 -> true",
      '"oui" -> true',
      '"maybe" -> false traced',
      "2 -> false traced",
      '"" -> false traced',
      "[] -> false traced",
      "{} -> false traced",
    ]);
  });
});
