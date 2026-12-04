// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/paths-characterization.test.ts — folders purged when an account with an odd stored name is deleted, and the JSON files of the account routes read on odd forms. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireConfigInstance, lireJsonFichier } from "../../src/accounts/http-routes";
import { deleteUserFull } from "../../src/accounts/suppression";

let t: BaseDeTest;
let R = "";
let restoreConfig: () => void = () => undefined;

const sandbox = (): string => join(R, "sandboxes");
const skills = (): string => join(R, "user_skills");

/** Account stored under `name` as is, its folders made under the safe name `safe`. */
async function account(name: string, safe: string): Promise<number> {
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin, must_change_pwd) VALUES (?, 's', 'h', 0, 0, 0)",
    [name],
  );
  for (const d of [
    join(skills(), safe, "s1"),
    join(sandbox(), safe, "skills", "s1"),
    join(sandbox(), safe, "memory"),
  ])
    mkdirSync(d, { recursive: true });
  const r = await t.base.get("SELECT id FROM users WHERE username=?", [name]);
  return Number(r?.["id"]);
}

/** Which of the folders of `safe` are still there. */
const left = (safe: string): string[] =>
  [
    ["skills", join(skills(), safe)],
    ["mirror", join(sandbox(), safe, "skills")],
    ["memory", join(sandbox(), safe, "memory")],
  ]
    .filter(([, p]) => existsSync(p as string))
    .map(([n]) => n as string);

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  R = realpathSync.native(mkdtempSync(join(tmpdir(), "elpis-accounts-paths-")));
  restoreConfig = surchargerConfig({
    DB_PATH: join(R, "user_db", "app.db"),
    SANDBOX_DIR: sandbox(),
    MEMORY_DIR: sandbox(),
    USER_SKILLS_DIR: skills(),
  });
});

afterEach(async () => {
  try {
    await t.fermer();
  } finally {
    restoreConfig();
    rmSync(R, { recursive: true, force: true });
  }
});

describe("account deletion: stored name → folders purged", () => {
  it("names holding path parts, reserved and folded names", async () => {
    const rows: [string, string][] = [
      ["../up", "up"],
      ["a/b", "ab"],
      ["/abs", "abs"],
      ["x\u0000y", "xy"],
      ["_svc", "_svc"],
      [".hidden", "hidden"],
      ["ok-name", "ok-name"],
    ];
    const outcome: [string, boolean, string[]][] = [];
    for (const [name, safe] of rows) {
      const id = await account(name, safe);
      outcome.push([name, await deleteUserFull(t.base, id), left(safe)]);
    }
    expect(outcome).toEqual([
      ["../up", true, []],
      ["a/b", true, []],
      ["/abs", true, []],
      ["x\u0000y", true, []],
      ["_svc", true, ["skills", "mirror", "memory"]],
      [".hidden", true, []],
      ["ok-name", true, []],
    ]);
  });
});

describe("JSON files of the account routes: form → value", () => {
  it("config.json and a JSON file: BOM, CR line ends, invalid UTF-8, a folder, a looping link, absent", async () => {
    const forms: [string, (p: string) => void][] = [
      ["object", (p) => writeFileSync(p, '{"a": 1}')],
      ["crlf", (p) => writeFileSync(p, '{\r\n"a": "x"\r\n}')],
      ["bom", (p) => writeFileSync(p, '\ufeff{"a": 1}')],
      ["invalid utf-8", (p) => writeFileSync(p, Buffer.from([0x7b, 0xff, 0x7d]))],
      ["list", (p) => writeFileSync(p, "[1]")],
      ["folder", (p) => mkdirSync(p)],
      ["looping link", (p) => symlinkSync(p, p)],
      ["absent", () => undefined],
    ];
    const rows: unknown[] = [];
    for (const [name, make] of forms) {
      const p = join(R, `${name.replaceAll(" ", "-")}.json`);
      make(p);
      rows.push([name, await lireConfigInstance(p), await lireJsonFichier(p)]);
    }
    expect(rows).toEqual([
      [
        "object",
        {
          a: 1,
        },
        {
          a: 1,
        },
      ],
      [
        "crlf",
        {
          a: "x",
        },
        {
          a: "x",
        },
      ],
      ["bom", {}, {}],
      ["invalid utf-8", {}, {}],
      ["list", {}, [1]],
      ["folder", {}, {}],
      ["looping link", {}, {}],
      ["absent", {}, {}],
    ]);
  });
});
