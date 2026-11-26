// SPDX-License-Identifier: MIT
/** apps/core/test/cli/fs-local-illisible.test.ts — `fs-local` of the doctor reports an unreadable mount table and fails. */
import type * as VerrousModule from "@elpis/locks";
import { describe, expect, it, vi } from "vitest";

vi.mock("@elpis/locks", async (original) => ({
  ...(await original<typeof VerrousModule>()),
  systemesDistants: () => null,
}));

import { fsLocal } from "../../src/cli/diagnostic";

describe("fsLocal", () => {
  it("unreadable mount table: message and exit code 1", () => {
    const out: string[] = [];
    const code = fsLocal(["/srv/elpis"], { sortie: (t) => out.push(t), erreur: (t) => out.push(t) });
    expect(code).toBe(1);
    expect(out.join("")).toBe("mount table unreadable\n");
  });
});
