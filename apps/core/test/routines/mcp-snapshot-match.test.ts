// SPDX-License-Identifier: MIT
/** apps/core/test/routines/mcp-snapshot-match.test.ts — how a routine's MCP snapshot finds the stored personal entry it names. */
import type { Base } from "@elpis/db";
import { brancherGardeUrl } from "@elpis/mcp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { rehydrateMcpSecrets } from "../../src/routines/planificateur";

const BASE = {} as Base;
beforeEach(() => brancherGardeUrl(async () => null));
afterEach(() => brancherGardeUrl(null));

const settings = (mcp: unknown[]) => ({ mcp_servers: mcp, shared_mcp_visible: [] }) as never;
const entry = (id: unknown) => ({ id, name: "Docs", type: "http", url: "https://docs.example/mcp" });

describe("a snapshot entry finds the stored entry by id, then address, then name", () => {
  it("by id (text or number as text)", async () => {
    for (const id of ["d", 5]) {
      const out = await rehydrateMcpSecrets(
        BASE,
        [{ id: String(id), url: "", name: "", manifest: "" }],
        settings([entry(id)]),
        true,
        1,
      );
      expect(
        out.map((c) => c.id),
        String(id),
      ).toEqual([id]);
    }
  });

  it('a stored entry with no usable id (0) is found by its address, not by id "0" (retired row: the id 0 was a key)', async () => {
    const out = await rehydrateMcpSecrets(
      BASE,
      [{ id: "0", url: "https://docs.example/mcp", name: "", manifest: "" }],
      settings([entry(0)]),
      true,
      1,
    );
    expect(out.map((c) => c.url)).toEqual(["https://docs.example/mcp"]);
    const none = await rehydrateMcpSecrets(
      BASE,
      [{ id: "0", url: "", name: "", manifest: "" }],
      settings([entry(0)]),
      true,
      1,
    );
    expect(none).toEqual([]);
  });
});
