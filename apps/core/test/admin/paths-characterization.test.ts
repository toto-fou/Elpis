// SPDX-License-Identifier: MIT
/** apps/core/test/admin/paths-characterization.test.ts — console paths on odd forms: prompt category → file or refusal, account name → sandbox /work, config.json read and rewritten when absent, a folder, a looping link, with a BOM, CR line ends or invalid UTF-8. */
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HttpError } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { travailBac } from "../../src/admin/bac";
import { lireConfigJson, modifierConfigJson } from "../../src/admin/config-sous-verrou";
import { lirePrompt, resoudreCategorie } from "../../src/admin/prompts-systeme";
import { reglerSystemePourTests } from "../../src/prompts/systeme";

let R = "";
let undo: (() => void)[] = [];

/** What a call gives: its value with `R` shown as `<R>`, or the HTTP refusal or error it raises. */
function outcome(f: () => unknown): unknown {
  try {
    const v = f();
    return typeof v === "string" ? v.replaceAll(R, "<R>") : v;
  } catch (e) {
    if (e instanceof HttpError) return `${e.statusCode} ${e.message.replaceAll(R, "<R>")}`;
    if (e instanceof Error) return `${e.name}: ${e.message.replaceAll(R, "<R>")}`;
    throw e;
  }
}

async function outcomeAsync(f: () => Promise<unknown>): Promise<unknown> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof HttpError) return `${e.statusCode} ${e.message.replaceAll(R, "<R>")}`;
    if (e instanceof Error) return `${e.name}: ${e.message.replaceAll(R, "<R>")}`;
    throw e;
  }
}

beforeEach(() => {
  R = realpathSync.native(mkdtempSync(join(tmpdir(), "elpis-admin-paths-")));
  undo = [];
});

afterEach(() => {
  for (const u of undo.reverse()) u();
  invalidateConfigCache();
  rmSync(R, { recursive: true, force: true });
});

describe("system prompt category → resolved file or refusal", () => {
  it("names, links inside and outside, a missing file, reserved names", () => {
    const systems = join(R, "systems");
    mkdirSync(systems);
    mkdirSync(join(R, "outside"));
    writeFileSync(join(systems, "a.md"), "a");
    writeFileSync(join(systems, "_TEMPLATE.md"), "t");
    writeFileSync(join(R, "outside", "x.md"), "x");
    symlinkSync("a.md", join(systems, "inside-link.md"));
    symlinkSync(join(R, "outside", "x.md"), join(systems, "outside-link.md"));
    symlinkSync(join(R, "outside", "absent.md"), join(systems, "dead-outside.md"));
    symlinkSync("../outside", join(systems, "up"));
    undo.push(reglerSystemePourTests({ dossierPrompts: () => systems }));
    const rows = [
      ["a"],
      ["inside-link"],
      ["outside-link"],
      ["dead-outside"],
      ["missing"],
      ["_TEMPLATE"],
      ["_TEMPLATE", true],
      ["../x"],
      ["up/x"],
      ["a/b"],
      [""],
      ["a\0"],
      ["é"],
      [" a"],
    ] as const;
    expect(rows.map(([c, t]) => [c, outcome(() => resoudreCategorie(c, t))])).toEqual([
      ["a", "<R>/systems/a.md"],
      ["inside-link", "<R>/systems/a.md"],
      ["outside-link", "400 path escapes systems/"],
      ["dead-outside", "400 path escapes systems/"],
      ["missing", "<R>/systems/missing.md"],
      ["_TEMPLATE", "404 reserved name"],
      ["_TEMPLATE", "<R>/systems/_TEMPLATE.md"],
      ["../x", "400 invalid category name"],
      ["up/x", "400 invalid category name"],
      ["a/b", "400 invalid category name"],
      ["", "400 invalid category name"],
      ["a\u0000", "400 invalid category name"],
      ["é", "400 invalid category name"],
      [" a", "400 invalid category name"],
    ]);
  });

  it("prompt folder reached through a link, or absent", () => {
    mkdirSync(join(R, "real"));
    writeFileSync(join(R, "real", "a.md"), "a");
    symlinkSync(join(R, "real"), join(R, "linked"));
    const rows: unknown[] = [];
    for (const folder of [join(R, "linked"), join(R, "absent")]) {
      const u = reglerSystemePourTests({ dossierPrompts: () => folder });
      try {
        rows.push(outcome(() => resoudreCategorie("a")));
      } finally {
        u();
      }
    }
    expect(rows).toEqual(["<R>/real/a.md", "500 SYSTEM_P directory missing: <R>/absent"]);
  });

  it("prompt text as read for the console: CR line ends, a BOM, invalid UTF-8, a folder, absent", () => {
    const files: [string, Buffer | null][] = [
      ["crlf.md", Buffer.from("l1\r\nl2\rl3\n")],
      ["bom.md", Buffer.from("﻿x")],
      ["bad.md", Buffer.from([0x61, 0xff])],
      ["dir.md", null],
    ];
    for (const [name, data] of files) {
      if (data === null) mkdirSync(join(R, name));
      else writeFileSync(join(R, name), data);
    }
    expect(
      [...files.map(([n]) => n), "absent.md"].map((n) => [n, outcome(() => lirePrompt(join(R, n), "c"))]),
    ).toEqual([
      [
        "crlf.md",
        {
          category: "c",
          content: "l1\nl2\nl3\n",
          size_chars: 9,
        },
      ],
      [
        "bom.md",
        {
          category: "c",
          content: "\ufeffx",
          size_chars: 2,
        },
      ],
      ["bad.md", "ErreurDecodage: 'utf-8' codec can't decode byte 0xff in position 1: invalid start byte"],
      ["dir.md", "500 read failed: [Errno 21] Is a directory: '<R>/dir.md'"],
      ["absent.md", "500 read failed: [Errno 2] No such file or directory: '<R>/absent.md'"],
    ]);
  });
});

describe("account name → sandbox /work folder", () => {
  it("safe names, an empty name, a link at the account folder", () => {
    mkdirSync(join(R, "sb"));
    mkdirSync(join(R, "outside"));
    symlinkSync(join(R, "outside"), join(R, "sb", "linked"));
    undo.push(surchargerConfig({ SANDBOX_DIR: join(R, "sb") }));
    const rows = [
      ["alice", 1],
      ["", 7],
      [null, 8],
      ["../evil", 2],
      ["a/b", 3],
      ["/abs", 4],
      ["linked", 5],
      ["_internal", 6],
    ] as const;
    expect(rows.map(([n, uid]) => [n, outcome(() => travailBac(n, uid))])).toEqual([
      ["alice", "<R>/sb/alice/work"],
      ["", "<R>/sb/user_7/work"],
      [null, "<R>/sb/user_8/work"],
      ["../evil", "<R>/sb/evil/work"],
      ["a/b", "<R>/sb/ab/work"],
      ["/abs", "<R>/sb/abs/work"],
      ["linked", "<R>/outside/work"],
      ["_internal", "<R>/sb/_internal/work"],
    ]);
  });
});

describe("config.json read and rewritten by the console", () => {
  const forms: [string, (p: string) => void][] = [
    ["absent", () => undefined],
    ["object", (p) => writeFileSync(p, '{"a": 1}')],
    ["crlf", (p) => writeFileSync(p, '{\r\n"a": 1\r\n}')],
    ["bom", (p) => writeFileSync(p, '﻿{"a": 1}')],
    ["invalid utf-8", (p) => writeFileSync(p, Buffer.from([0x7b, 0xff, 0x7d]))],
    ["folder", (p) => mkdirSync(p)],
    ["looping link", (p) => symlinkSync(p, p)],
    ["dead link", (p) => symlinkSync(join(R, "absent.json"), p)],
  ];

  it("read: form → object", () => {
    const rows: unknown[] = [];
    for (const [name, make] of forms) {
      const p = join(R, `${name.replaceAll(" ", "-")}.json`);
      make(p);
      const u = surchargerConfig({ CONFIG_JSON_PATH: p });
      try {
        rows.push([name, outcome(() => lireConfigJson())]);
      } finally {
        u();
      }
    }
    expect(rows).toEqual([
      ["absent", {}],
      [
        "object",
        {
          a: 1,
        },
      ],
      [
        "crlf",
        {
          a: 1,
        },
      ],
      ["bom", {}],
      ["invalid utf-8", {}],
      ["folder", {}],
      ["looping link", {}],
      ["dead link", {}],
    ]);
  });

  it("rewrite: form → refusal or the file written (a link is replaced by a file)", async () => {
    const rows: unknown[] = [];
    for (const [name, make] of forms) {
      const p = join(R, `${name.replaceAll(" ", "-")}.json`);
      make(p);
      const u = surchargerConfig({ CONFIG_JSON_PATH: p });
      try {
        const r = await outcomeAsync(() =>
          modifierConfigJson((cfg) => {
            cfg["b"] = 2;
          }),
        );
        const st = lstatSync(p, { throwIfNoEntry: false });
        const after =
          st === undefined
            ? "absent"
            : st.isSymbolicLink()
              ? "link"
              : st.isDirectory()
                ? "folder"
                : readFileSync(p, "utf8");
        rows.push([name, r ?? "written", after]);
      } finally {
        u();
      }
    }
    expect(rows).toEqual([
      ["absent", "written", '{\n  "b": 2\n}\n'],
      ["object", "written", '{\n  "a": 1,\n  "b": 2\n}\n'],
      ["crlf", "written", '{\n  "a": 1,\n  "b": 2\n}\n'],
      ["bom", "500 config.json est illisible : corrigez-le avant d'enregistrer.", '\ufeff{"a": 1}'],
      ["invalid utf-8", "500 config.json est illisible : corrigez-le avant d'enregistrer.", "{\ufffd}"],
      ["folder", "500 config.json est illisible : corrigez-le avant d'enregistrer.", "folder"],
      ["looping link", "written", '{\n  "b": 2\n}\n'],
      ["dead link", "written", '{\n  "b": 2\n}\n'],
    ]);
  });
});
