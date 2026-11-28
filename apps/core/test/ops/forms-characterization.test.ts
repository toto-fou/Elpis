// SPDX-License-Identifier: MIT
/** apps/core/test/ops/forms-characterization.test.ts — how the operations code reads a remote backup setting, a schedule, a cell moved between engines and the session cut-off of a config file: form → outcome tables. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// eslint-disable-next-line elpis/no-python-shim -- the decoder's float wrapper is an input form of the reader under test
import { FlottantPy } from "@elpis/common";
import { afterAll, describe, expect, it } from "vitest";

import { fermerToutesSessions } from "../../src/ops/restauration";
import type { RemoteConfig } from "../../src/ops/sauvegarde-distante";
import { nextRunAt, normalizeRemoteConfig } from "../../src/ops/sauvegarde-distante";
import { coerce, ErreurCoercition } from "../../src/ops/transfert";

const FORMS: readonly (readonly [string, unknown])[] = [
  ["true", true],
  ["false", false],
  ["1", 1],
  ["0", 0],
  ['"true"', "true"],
  ['"false"', "false"],
  ['"off"', "off"],
  ['" "', " "],
  ["null", null],
  ["[]", []],
  ["[1]", [1]],
];

function field(key: string, value: unknown, pick: keyof RemoteConfig): unknown {
  return normalizeRemoteConfig({ [key]: value })[pick];
}

describe("a flag of the remote backup", () => {
  it("enabled and strict_host_key_checking, form → value", () => {
    expect(
      FORMS.map(([name, v]) => [
        name,
        field("enabled", v, "enabled"),
        field("strict_host_key_checking", v, "strict_host_key_checking"),
      ]),
    ).toEqual([
      ["true", true, true],
      ["false", false, false],
      ["1", true, true],
      ["0", false, false],
      ['"true"', true, true],
      ['"false"', false, false],
      ['"off"', false, false],
      ['" "', false, true],
      ["null", false, false],
      ["[]", false, true],
      ["[1]", false, true],
    ]);
  });

  it("absent keys: off, and strict", () => {
    const n = normalizeRemoteConfig({});
    expect([n["enabled"], n["strict_host_key_checking"], n["schedule_enabled"]]).toEqual([
      false,
      true,
      false,
    ]);
  });
});

describe("the numbers of the remote backup", () => {
  const FORMS_NUMBER: readonly (readonly [string, unknown])[] = [
    ["2200", 2200],
    ["2200.9", 2200.9],
    ['"2200"', "2200"],
    ['" 2200 "', " 2200 "],
    ['"22.5"', "22.5"],
    ['"abc"', "abc"],
    ["0", 0],
    ["-5", -5],
    ["99999", 99999],
    ["null", null],
    ["true", true],
    ["NaN", Number.NaN],
  ];
  it("port, schedule_every, timeout_sec", () => {
    expect(
      FORMS_NUMBER.map(([name, v]) => [
        name,
        field("port", v, "port"),
        field("schedule_every", v, "schedule_every"),
        field("timeout_sec", v, "timeout_sec"),
      ]),
    ).toEqual([
      ["2200", 2200, 999, 2200],
      ["2200.9", 2200, 999, 2200],
      ['"2200"', 2200, 999, 2200],
      ['" 2200 "', 2200, 999, 2200],
      ['"22.5"', 22, 1, 300],
      ['"abc"', 22, 1, 300],
      ["0", 22, 1, 300],
      ["-5", 1, 1, 10],
      ["99999", 65535, 999, 3600],
      ["null", 22, 1, 300],
      ["true", 22, 1, 300],
      ["NaN", 22, 1, 300],
    ]);
  });
});

describe("the schedule", () => {
  const cfg = (o: Record<string, unknown>) => ({ enabled: true, schedule_enabled: true, ...o });
  it("next_run_at over forms of the last send", () => {
    const at = (last: unknown, extra: Record<string, unknown> = {}) =>
      nextRunAt(normalizeRemoteConfig(cfg({ last_send: last, ...extra })), 1000);
    expect([
      at({}),
      at({ at: 500 }),
      at({ at: new FlottantPy(500) }),
      at({ at: 500, ok: false }),
      at({ at: 500, ok: false, incomplete: true }),
      at({ at: "500" }),
      at({ at: 500 }, { schedule_unit: "hours", schedule_every: 2 }),
      at({ at: 500 }, { schedule_unit: "weeks" }),
      nextRunAt(normalizeRemoteConfig({ enabled: true }), 1000),
    ]).toEqual([1000, 86900, 86900, 4100, 4100, 1000, 7700, 86900, null]);
  });
});

describe("a cell moved between engines", () => {
  it("coerce to an integer column", () => {
    const out = (v: unknown) => {
      try {
        return String(coerce(v, "int"));
      } catch (e) {
        return e instanceof ErreurCoercition ? "rejected" : "other";
      }
    };
    expect([7, 7.5, "12", " 12 ", "12.0", "1_0", "abc", "", true, 2n ** 60n].map(out)).toEqual([
      "7",
      "rejected",
      "12",
      "12",
      "12",
      "rejected",
      "rejected",
      "rejected",
      "1",
      "1152921504606846976",
    ]);
  });
});

describe("the session cut-off written to a config file", () => {
  const dossier = mkdtempSync(path.join(tmpdir(), "elpis-ops-"));
  afterAll(() => rmSync(dossier, { recursive: true, force: true }));

  it("keeps a larger stored value and replaces an unreadable one", async () => {
    const read = async (stored: unknown): Promise<unknown> => {
      const chemin = path.join(dossier, "config.json");
      writeFileSync(chemin, JSON.stringify({ security: { session: { global_min_ts: stored } } }));
      await fermerToutesSessions(chemin, 1000);
      return (JSON.parse(readFileSync(chemin, "utf-8")) as { security: { session: Record<string, unknown> } })
        .security.session["global_min_ts"];
    };
    const forms: unknown[] = [500, 5000, "5000", "x", null, true, []];
    const out: unknown[] = [];
    for (const f of forms) out.push(await read(f));
    expect(out).toEqual([1000, 5000, 5000, 1000, 1000, 1000, 1000]);
  });
});
