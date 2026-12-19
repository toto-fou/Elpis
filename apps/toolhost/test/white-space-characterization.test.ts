// SPDX-License-Identifier: MIT
/** apps/toolhost/test/white-space-characterization.test.ts — which characters the tool host reads as white space, site by site: CSS of a page in preview, context lines of an edit, `since=` of list_files, cells of a Robot Framework file; one row per character. */
import { afterAll, describe, expect, it } from "vitest";

import { rewriteCss } from "../src/apercu-reecriture";
import { AgentClient } from "../src/files";
import type { AgentListing } from "../src/files";
import { Espace } from "../src/mcp/espace";
import { trouverAvecContexte } from "../src/mcp/fs/edition";
import { parseSince } from "../src/mcp/fs/since";
import { GitAccount } from "../src/mcp/git/common";
import { gitRf } from "../src/mcp/git/rf";
import { BacTest, dossierTemporaire } from "./files/aides";

/** The separators FS and US (U+001C, U+001F), three white space characters (space, U+0085, U+3000) and U+FEFF, which is no white space. */
const CHARS = ["\x1c", "\x1f", " ", "\x85", "\u3000", "\ufeff"] as const;

/** What `f` gives for each character of `CHARS`, in order. */
const rows = (f: (c: string) => unknown): unknown[] => CHARS.map((c) => f(c));

describe("CSS of a page in preview: root-absolute references rewritten", () => {
  const rewritten = (css: string): boolean => rewriteCss(css, "/p/~r/d/").includes("/p/~r/d/");

  it("the character inside url( )", () => {
    expect(rows((c) => rewritten(`a{background:url(${c}/a.png)}`))).toEqual([
      false,
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it("the character after @import", () => {
    expect(rows((c) => rewritten(`@import${c}"/a.css";`))).toEqual([false, false, true, true, true, false]);
  });
});

describe("context lines of an edit", () => {
  it("a context line holding the character matches one holding a space", () => {
    expect(rows((c) => trouverAvecContexte(`x${c}y\nTARGET\n`, "TARGET", ["x y"], []))).toEqual([
      [],
      [],
      [4],
      [4],
      [4],
      [],
    ]);
  });
});

describe("list_files since=", () => {
  const NOW = 1_800_000_000;

  it("a duration with the character before its unit", () => {
    expect(rows((c) => parseSince(`1${c}h`, NOW))).toEqual([
      null,
      null,
      NOW - 3600,
      NOW - 3600,
      NOW - 3600,
      null,
    ]);
  });

  it("a date and a time split by the character", () => {
    const noon = new Date(2025, 0, 1, 12, 30).getTime() / 1000;
    expect(rows((c) => parseSince(`2025-01-01${c}12:30:00`, NOW))).toEqual([
      null,
      null,
      noon,
      noon,
      noon,
      null,
    ]);
  });
});

describe("cells of a Robot Framework file (git_rf scan)", () => {
  const [racine, cleanUp] = dossierTemporaire("white-space-rf-");
  afterAll(cleanUp);
  const bac = new BacTest(racine, "alice");

  /** A repository `p` holding one file `kw.robot`, answered from memory. */
  class RobotSpace extends Espace {
    private readonly data: Buffer;

    constructor(text: string) {
      super(bac.sandboxPath, 7, new AgentClient(bac));
      this.data = Buffer.from(text, "utf8");
    }

    override async stats(rels: Iterable<string>) {
      return [...rels].map(
        (p) =>
          ({
            path: p,
            kind: "dir",
            link: false,
            size: "0",
            mtime_ns: "0",
            mode: 0o755,
            ino: "1",
            dev: 1,
          }) as const,
      );
    }

    override async lister(): Promise<AgentListing> {
      const file = {
        path: "p/kw.robot",
        kind: "file",
        size: String(this.data.length),
        mtime_ns: "0",
        mode: 0o644,
      } as const;
      return { entries: [file], truncated: false, errors: 0 };
    }

    override async lirePlusieurs(rels: Iterable<string>) {
      return new Map([...rels].map((r) => [r, this.data] as const));
    }
  }

  const scan = async (text: string): Promise<unknown> => {
    const account = new GitAccount("alice", new RobotSpace(text), {
      gitCredential: async () => null,
      connectorHosts: async () => [],
      connectorScopes: async () => [],
    });
    const r = await gitRf(account, {
      repo: "p",
      action: "scan",
      subfolder: "",
      keyword_name: "",
      keywords_used: [],
      test_file_path: "",
      suite_doc: "",
      fuzzy: false,
    });
    return r["catalog_text"];
  };

  it("the character around the name of a section", async () => {
    const found = "── kw (1 kw) import: kw.robot\n   • My Kw  ";
    expect(await Promise.all(rows((c) => scan(`***${c}Keywords${c}***\nMy Kw\n    Log    x\n`)))).toEqual([
      "",
      "",
      found,
      found,
      found,
      "",
    ]);
  });

  it("the character between two arguments", async () => {
    const two = "── kw (1 kw) import: kw.robot\n   • My Kw  ${a} ${b}";
    expect(
      await Promise.all(rows((c) => scan(`*** Keywords ***\nMy Kw\n    [Arguments]    \${a}${c}\${b}\n`))),
    ).toEqual([
      "── kw (1 kw) import: kw.robot\n   • My Kw  ${a}\x1c${b}",
      "── kw (1 kw) import: kw.robot\n   • My Kw  ${a}\x1f${b}",
      two,
      two,
      two,
      "── kw (1 kw) import: kw.robot\n   • My Kw  ${a}\ufeff${b}",
    ]);
  });
});
