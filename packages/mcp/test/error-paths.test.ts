// SPDX-License-Identifier: MIT
/** packages/mcp/test/error-paths.test.ts — former silent failures are traced or narrowed. */
import "./environnement";

import { brancherJournal } from "@elpis/commun";
import { afterEach, describe, expect, it } from "vitest";

import { course } from "../src";
import { capturerJournal } from "./aides";

afterEach(() => brancherJournal(null));

describe("mcp error paths", () => {
  it("an abandoned call that fails after the abort is traced at debug", async () => {
    const lignes = capturerJournal();
    const ctl = new AbortController();
    const abandonnee = new Promise<number>((_, rejeter) => setTimeout(() => rejeter(new Error("late")), 5));
    const course1 = course(abandonnee, ctl.signal);
    ctl.abort();
    await expect(course1).rejects.toBeDefined();
    await new Promise((r) => setTimeout(r, 20));
    expect(lignes.some((l) => l.niveau === "debug" && l.message.includes("abandoned call failed"))).toBe(
      true,
    );
  });
});
