// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/mcp-unreadable.test.ts — an entry the core could not read comes back as a placeholder: it keeps its id (a number as its digits) so that a save can name it. */
import { describe, expect, it } from "vitest";

import { normalizeMcpServers } from "../../src/features/settings/document";

describe("placeholder of an unreadable MCP entry", () => {
  it("keeps its id, its flag and its name, with a number as its digits", () => {
    const [a, b] = normalizeMcpServers([
      { id: "g", name: "Odd", unreadable: true },
      { id: 7, unreadable: true },
    ]);
    expect(a).toMatchObject({ id: "g", name: "Odd", unreadable: true });
    expect(b).toMatchObject({ id: "7", name: "", unreadable: true });
  });
});
