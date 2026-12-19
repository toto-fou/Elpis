// SPDX-License-Identifier: MIT
/** apps/core/test/images/path-forms.test.ts — the image store's root from the database path, the file a stored relative path designates (absolute, `..`, a link that leaves the store, a missing tail), and one physical folder for every store operation. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  storedFile,
  deleteUserDir,
  getImage,
  root,
  saveImages,
  sweepOrphans,
} from "../../src/images/magasin";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAUklEQVR4nO3PMQ0AIADAMEAI/qUgCxEcDcmqYJtn7/GzpQNeNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oF2vFwFk2XER3gAAAABJRU5ErkJggg==",
  "base64",
);

/** Temporary root, written `{T}` in the rows: store `db/generated_images` with `1/a.png` and `1/lnk` → `out/sub`, and `out/a.png` beside it. */
let T = "";

const at = (s: string): string => s.replaceAll("{T}", T);
const back = (s: string | null): string | null => (s === null ? null : s.replaceAll(T, "{T}"));

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-image-paths-")));
  mkdirSync(path.join(T, "db", "generated_images", "1"), { recursive: true });
  mkdirSync(path.join(T, "out", "sub"), { recursive: true });
  writeFileSync(path.join(T, "db", "generated_images", "1", "a.png"), "png");
  writeFileSync(path.join(T, "out", "a.png"), "png");
  symlinkSync(path.join(T, "out", "sub"), path.join(T, "db", "generated_images", "1", "lnk"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

describe("root: database path → image store", () => {
  const rows: [string, string][] = [
    ["{T}/db/app.db", "{T}/db/generated_images"],
    ["app.db", "generated_images"],
    ["", "generated_images"],
    ["{T}/db/sub/../app.db", "{T}/db/sub/../generated_images"],
  ];
  it.each(rows)("%j → %j", (dbPath, expected) => {
    const undo = surchargerConfig({ DB_PATH: at(dbPath) });
    try {
      expect(back(root())).toBe(expected);
    } finally {
      undo();
    }
  });
});

describe("storedFile: stored relative path → file under the store, or null", () => {
  let undo: () => void = () => undefined;
  beforeAll(() => {
    undo = surchargerConfig({ DB_PATH: path.join(T, "db", "app.db") });
  });
  afterAll(() => {
    undo();
  });

  const rows: [string, string | null][] = [
    ["1/a.png", "{T}/db/generated_images/1/a.png"],
    ["1//a.png", "{T}/db/generated_images/1/a.png"],
    ["1/../1/a.png", "{T}/db/generated_images/1/a.png"],
    ["1/missing/x.png", "{T}/db/generated_images/1/missing/x.png"],
    ["{T}/db/generated_images/1/a.png", "{T}/db/generated_images/1/a.png"],
    ["{T}/out/a.png", null],
    ["../app.db", null],
    ["1/lnk/x.png", null],
    ["1/lnk/../a.png", null],
    ["", null],
  ];
  it.each(rows)("%j → %j", (rel, expected) => {
    expect(back(storedFile(at(rel)))).toBe(expected);
  });
});

describe("a database path with `..` after a link: every store operation in the same physical folder", () => {
  /** `{T}/x/link` → `{T}/y/a`: the database folder `{T}/x/link/../db` is `{T}/y/db` once the link is followed, `{T}/x/db` when `..` is folded on the text. */
  let t: BaseDeTest;
  let undo: () => void = () => undefined;
  const physical = (...parts: string[]): string => path.join(T, "y", "db", "generated_images", ...parts);
  const listed = (uid: number, id: string): string[] =>
    readdirSync(physical(String(uid)))
      .filter((f) => f.startsWith(id))
      .sort();

  beforeAll(async () => {
    mkdirSync(path.join(T, "x"));
    mkdirSync(path.join(T, "y", "a"), { recursive: true });
    mkdirSync(path.join(T, "y", "db"));
    symlinkSync(path.join(T, "y", "a"), path.join(T, "x", "link"));
    undo = surchargerConfig({
      DB_PATH: `${T}/x/link/../db/app.db`,
      CONFIG_JSON_PATH: path.join(T, "absent.json"),
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    for (const name of ["alice", "bob"])
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
        [name, "s", "h", 0, 0],
      );
  });

  afterAll(async () => {
    undo();
    await t.fermer();
  });

  const save = async (uid: number, keep = 50): Promise<string> => {
    const [ref] = await saveImages(t.base, uid, null, "a lighthouse", {
      model: "m",
      params: {},
      results: [
        { data: PNG, mime: "image/png", width: 64, height: 48, seed: 1, revisedPrompt: "", extra: {} },
      ],
      keep,
    });
    if (ref === undefined) throw new Error("no reference");
    return ref.id;
  };

  it("an image is written where getImage finds it; the retention removes the files of the one it drops", async () => {
    const first = await save(1);
    expect(back((await getImage(t.base, 1, first))?.path ?? null)).toBe(
      `{T}/y/db/generated_images/1/${first}.png`,
    );
    await t.base.run("UPDATE generated_images SET created_at=created_at-100 WHERE id=?", [first]);
    const second = await save(1, 1);
    expect([listed(1, first), listed(1, second)]).toEqual([[], [`${second}.png`, `${second}.thumb.webp`]]);
  });

  it("deleteUserDir removes the folder the account's images were written in", async () => {
    await save(2);
    expect(existsSync(physical("2"))).toBe(true);
    await deleteUserDir(2);
    expect(existsSync(physical("2"))).toBe(false);
  });

  it("sweepOrphans lists and removes in the folder the images are written in", async () => {
    const kept = await save(1);
    mkdirSync(physical("99"));
    writeFileSync(physical("99", "a.png"), "x");
    const stray = physical("1", `${"f".repeat(32)}.png`);
    writeFileSync(stray, "x");
    const old = Date.now() / 1000 - 7200;
    utimesSync(stray, old, old);
    expect(await sweepOrphans(t.base, { keep: 50 })).toBe(2);
    expect([existsSync(physical("99")), existsSync(stray), existsSync(physical("1", `${kept}.png`))]).toEqual(
      [false, false, true],
    );
  });

  it("nothing lands in the folder the path names before its link is followed", () => {
    expect(existsSync(path.join(T, "x", "db"))).toBe(false);
  });
});
