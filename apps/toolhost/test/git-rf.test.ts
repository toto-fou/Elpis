// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-rf.test.ts — `git_rf` on a real folder: libraries read in Python and Robot Framework files, search of a keyword, settings block. */
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gitRf } from "../src/mcp/git/rf";
import { PYTHON } from "./files/aides";
import { agentAccount, realHost, writeFile } from "./git-real-host";
import type { RealHost } from "./git-real-host";

const PYTHON_LIBRARY = `class Helper:
    def not_a_keyword(self): pass

class App_Lib:
    """The library."""
    if True:
        def nested_way(self): pass
    def open_app(self, name, retries=3, *tags, wait="1 s"):
        """Opens the app.

            Indented detail."""
    async def not_a_keyword_either(self): pass
    def _private(self): pass
`;
const RESOURCE = `*** Settings ***
Library    OperatingSystem

*** Keywords ***
Log In
    [Documentation]    Signs in.
    [Arguments]    \${user}    \${password}=secret
    Input Text    id    \${user}

# a comment
Open App Twice
    Open App    a

*** Variables ***
Not A Keyword
`;

describe.skipIf(!PYTHON)("git_rf", () => {
  let host: RealHost;
  const rf = (a: Partial<Parameters<typeof gitRf>[1]>): Promise<Dict> =>
    gitRf(agentAccount(host), {
      ...{ repo: "p", action: "scan", subfolder: "", keyword_name: "", keywords_used: [] },
      ...{ test_file_path: "", suite_doc: "", fuzzy: true },
      ...a,
    });

  beforeEach(async () => {
    host = await realHost();
    const p = path.join(host.work, "p");
    mkdirSync(path.join(p, ".git"), { recursive: true });
    writeFile(p, "libs/AppLib.py", PYTHON_LIBRARY);
    writeFile(p, "libs/pkg/__init__.py", "def ping(): pass\n");
    writeFile(p, "libs/broken.py", "def (:\n");
    writeFile(p, "res/common.resource", RESOURCE);
    writeFile(p, "tests/ignored.robot", "*** Keywords ***\nIgnored\n");
    writeFile(p, "libs/test_ignored.py", "def ignored(): pass\n");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await host.close();
  });

  it("scan: keywords of each library, the import that reaches it, neither tests nor unreadable files", async () => {
    expect(await rf({})).toMatchObject({
      ok: true,
      libraries_found: 3,
      import_summary: [
        { library: "AppLib", import: "libs/AppLib.py", keywords: 2 },
        { library: "__init__", import: "libs.pkg.__init__", keywords: 1 },
        { library: "common", import: "res/common.resource", keywords: 2 },
      ],
      catalog_text: [
        "── AppLib (2 kw) import: libs/AppLib.py",
        "   • Open App  name retries",
        "   • Nested Way  ",
        "── __init__ (1 kw) import: libs.pkg.__init__",
        "   • Ping  ",
        "── common (2 kw) import: res/common.resource",
        "   • Log In  ${user} ${password}",
        "   • Open App Twice  ",
      ].join("\n"),
    });
    expect(await rf({ subfolder: "res" })).toMatchObject({ libraries_found: 1 });
    expect(await rf({ subfolder: "absent" })).toMatchObject({ ok: false });
  });

  it("find: the exact name first, arguments with their defaults, documentation", async () => {
    expect(await rf({ action: "find", keyword_name: "open_app" })).toMatchObject({
      found: true,
      query: "open_app",
      count: 2,
      matches: [
        {
          keyword: "Open App",
          library: "AppLib",
          file: "libs/AppLib.py",
          import: "libs/AppLib.py",
          args: [
            { name: "name", required: true },
            { name: "retries", required: false, default: "3" },
          ],
          doc: "Opens the app.\n\nIndented detail.",
          exact: true,
        },
        { keyword: "Open App Twice", library: "common", exact: false },
      ],
    });
    expect(await rf({ action: "find", keyword_name: "log in" })).toMatchObject({
      matches: [
        {
          args: [
            { name: "${user}", required: true },
            { name: "${password}", required: false, default: "secret" },
          ],
          doc: "Signs in.",
        },
      ],
    });
    expect(await rf({ action: "find", keyword_name: "Open App", fuzzy: false })).toMatchObject({ count: 1 });
    expect(await rf({ action: "find", keyword_name: "nothing" })).toMatchObject({
      found: false,
      matches: [],
    });
    expect(await rf({ action: "find" })).toMatchObject({ ok: false, error: "keyword_name_required" });
  });

  it("settings: one line per library needed, the keywords nobody has", async () => {
    const used = ["Open App", "Log In", "Nested Way", "Click Element", "Unknown Keyword"];
    expect(await rf({ action: "settings", keywords_used: used, suite_doc: "My suite" })).toMatchObject({
      settings_block: [
        "*** Settings ***",
        "Documentation    My suite",
        "",
        "Library    libs/AppLib.py",
        "Resource    res/common.resource",
        "Library    SeleniumLibrary    timeout=10s",
      ].join("\n"),
      resolved: [
        { keyword: "Open App", library: "AppLib" },
        { keyword: "Log In", library: "common" },
        { keyword: "Nested Way", library: "AppLib" },
        { keyword: "Click Element", library: "SeleniumLibrary" },
      ],
      unresolved: ["Unknown Keyword"],
    });
    expect(await rf({ action: "settings" })).toMatchObject({ ok: false });
  });
});
