// SPDX-License-Identifier: MIT
/** apps/toolhost/test/paths-characterization.test.ts — where the tool host puts or finds its files: toolhost.json and its path keys, the account's skills folder, the write locks, the agent socket and relay folder, and the sheet parts a workbook's relationships name. */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { ecrireZip } from "@elpis/common";
import { config, overrideConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadConfig, configPath } from "../src/config";
import { AgentClient } from "../src/files/agent";
import { locksBase } from "../src/files/verrou-ecriture";
import { dossierPersoDuCompte } from "../src/mcp/skill-run/outil";
import { ArchiveOffice } from "../src/office/archive";
import { sheets } from "../src/office/xlsx";
import { BacTest } from "./files/aides";

/** `{T}`: `real/inner`, `deep` → real/inner, `link` → real, `U` (skills stores) and `linkU` → U, `SB` (sandboxes). */
let T = "";

beforeAll(() => {
  T = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-toolhost-paths-")));
  mkdirSync(path.join(T, "real", "inner"), { recursive: true });
  mkdirSync(path.join(T, "U"));
  mkdirSync(path.join(T, "SB"));
  symlinkSync("real/inner", path.join(T, "deep"));
  symlinkSync("real", path.join(T, "link"));
  symlinkSync("U", path.join(T, "linkU"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const withT = (s: string): string => s.replaceAll("{T}", T);
const shown = (s: string): string =>
  s
    .replaceAll(T, "{T}")
    .replaceAll(config.DATA_DIR, "<data>")
    .replaceAll(config.PROJECT_ROOT, "<root>")
    .replaceAll(homedir(), "<HOME>");

describe("toolhost.json path keys: absolute kept as written (empty and `.` parts dropped), relative resolved under the data folder", () => {
  const rows: [string, string][] = [
    ["/abs//x/./y/", "/abs/x/y"],
    ["//abs/x", "/abs/x"],
    ["{T}/deep/../x", "{T}/deep/../x"],
    ["./a//b/", "<data>/a/b"],
    ["~/t", "<HOME>/t"],
  ];
  it.each(rows)("%j → %j", (value, expected) => {
    const file = path.join(T, "toolhost.json");
    writeFileSync(
      file,
      JSON.stringify({ token_file: withT(value), sandbox_dir: withT(value), db_path: withT(value) }),
    );
    const c = loadConfig(file, {});
    expect([shown(c.token_file), shown(c.sandbox_dir), shown(c.db_path)]).toEqual([
      expected,
      expected,
      expected,
    ]);
  });

  const envRows: [Record<string, string>, string][] = [
    [{}, "<root>/toolhost.json"],
    [{ TOOLHOST_CONFIG: " /a//b/./t.json " }, "/a//b/./t.json"],
    [{ TOOLHOST_CONFIG: "rel/./t.json" }, "<root>/rel/./t.json"],
    [{ TOOLHOST_CONFIG: "x/../t.json" }, "<root>/x/../t.json"],
    [{ TOOLHOST_CONFIG: "/a/../t.json" }, "/a/../t.json"],
    [{ TOOLHOST_CONFIG: "~/t.json" }, "<HOME>/t.json"],
  ];
  it.each(envRows)("TOOLHOST_CONFIG %j → %j", (env, expected) => {
    expect(shown(configPath(env))).toBe(expected);
  });
});

describe("dossierPersoDuCompte: the protected store when it exists, else the mirror `<P>/skills`, else the store; a store that is a link loop is not there", () => {
  it.each([
    ["alice", "{T}/U/alice"],
    ["bob", "{T}/SB/bob/skills"],
    ["carol", "{T}/U/carol"],
    ["dave", "{T}/SB/dave/skills"],
    ["e/v\0e", "{T}/U/eve"],
  ])("%j → %j", (username, expected) => {
    mkdirSync(path.join(T, "U", "alice"), { recursive: true });
    mkdirSync(path.join(T, "SB", "bob", "skills"), { recursive: true });
    mkdirSync(path.join(T, "SB", "dave", "skills"), { recursive: true });
    rmSync(path.join(T, "U", "dave"), { force: true });
    symlinkSync("dave", path.join(T, "U", "dave"));
    vi.stubEnv("APP_USER_SKILLS_DIR", path.join(T, "linkU"));
    const restore = overrideConfig({ SANDBOX_DIR: path.join(T, "SB") });
    try {
      expect(shown(dossierPersoDuCompte(username))).toBe(expected);
    } finally {
      restore();
    }
  });
});

describe("write locks, agent socket and relay folder", () => {
  it("locksBase: APP_SANDBOX_DIR (links followed), else SANDBOX_DIR, then `.write_locks`", () => {
    vi.stubEnv("APP_SANDBOX_DIR", path.join(T, "link"));
    expect(shown(locksBase() ?? "")).toBe("{T}/real/.write_locks");
    vi.stubEnv("APP_SANDBOX_DIR", "");
    const restore = overrideConfig({ SANDBOX_DIR: `${T}/deep/..` });
    try {
      expect(shown(locksBase() ?? "")).toBe("{T}/real/.write_locks");
    } finally {
      restore();
    }
  });

  it("the agent socket is `<P>/.elpis-agent/agent.sock`, the relay folder a sibling of the accounts", () => {
    const bac = new BacTest(path.join(T, "agent"));
    const client = new AgentClient(bac);
    expect([client.socketPath, client.relayDir]).toEqual([bac.socket, bac.relais]);
  });
});

describe("sheets: the part each workbook relationship names", () => {
  const DATE: [number, number, number, number, number, number] = [2020, 1, 1, 0, 0, 0];
  const zip = (files: Record<string, string>): string => {
    const file = path.join(T, `w${Math.random().toString(16).slice(2)}.xlsx`);
    writeFileSync(
      file,
      ecrireZip(
        Object.entries(files).map(([nom, text]) => ({
          nom,
          donnees: Buffer.from(text),
          dateHeure: DATE,
          attributsExternes: 0o600 << 16,
        })),
      ),
    );
    return file;
  };
  const officeDocument = (target: string): string =>
    `<Relationships><Relationship Id="o" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;
  const TARGETS = [
    "worksheets/sheet1.xml",
    "/xl/worksheets/sheet2.xml",
    "./worksheets/sheet3.xml",
    "../xl/worksheets/sheet4.xml",
    "worksheets//sheet5.xml",
    "worksheets/sheet6.xml/",
  ];
  const workbook = (count: number): string =>
    `<workbook><sheets>${Array.from({ length: count }, (_, i) => `<sheet name="s${i + 1}" id="r${i + 1}"/>`).join("")}</sheets></workbook>`;
  const rels = TARGETS.map((t, i) => `<Relationship Id="r${i + 1}" Target="${t}"/>`).join("");

  it("workbook in xl/", async () => {
    const file = zip({
      "_rels/.rels": officeDocument("xl/workbook.xml"),
      "xl/workbook.xml": workbook(7),
      "xl/_rels/workbook.xml.rels": `<Relationships>${rels}</Relationships>`,
    });
    const got = (await sheets(new ArchiveOffice(readFileSync(file)))).map((s) => s.member);
    expect(got).toEqual([
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/worksheets/sheet3.xml",
      "xl/../xl/worksheets/sheet4.xml",
      "xl/worksheets/sheet5.xml",
      "xl/worksheets/sheet6.xml",
      "xl/worksheets/sheet7.xml",
    ]);
  });

  it("workbook at the archive root", async () => {
    const file = zip({
      "_rels/.rels": officeDocument("/workbook.xml"),
      "workbook.xml": workbook(2),
      "_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="worksheets/a.xml"/></Relationships>`,
    });
    const got = (await sheets(new ArchiveOffice(readFileSync(file)))).map((s) => s.member);
    expect(got).toEqual(["worksheets/a.xml", "./worksheets/sheet2.xml"]);
  });
});
