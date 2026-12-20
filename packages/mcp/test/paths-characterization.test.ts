// SPDX-License-Identifier: MIT
/** packages/mcp/test/paths-characterization.test.ts — where the manifest is read and written: APP_MCP_MANIFEST as written (`~` expanded, relative to the root), else <root>/mcp.json. */
import "./environnement";

import { homedir } from "node:os";

import { surchargerConfig } from "@elpis/config";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { manifestPath } from "../src/manifeste";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("manifestPath", () => {
  const rows: [string | undefined, string][] = [
    [undefined, "/root/r/mcp.json"],
    ["  ", "/root/r/mcp.json"],
    ["/a/m.json", "/a/m.json"],
    [" /a//b/./m.json ", "/a//b/./m.json"],
    ["rel/./m.json", "/root/r/rel/./m.json"],
    ["x/../m.json", "/root/r/x/../m.json"],
    ["~/m.json", "<HOME>/m.json"],
  ];
  it.each(rows)("APP_MCP_MANIFEST %j → %j", (value, expected) => {
    vi.stubEnv("APP_MCP_MANIFEST", value);
    onTestFinished(surchargerConfig({ PROJECT_ROOT: "/root/r" }));
    expect(manifestPath().replace(homedir(), "<HOME>")).toBe(expected);
  });
});
