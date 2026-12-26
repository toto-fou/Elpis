// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-search.test.ts — how close a row is to the typed text, and the typing mistakes accepted in a command name. */
import { describe, expect, it } from "vitest";

import { oneMistake, rankFor, wordsOf } from "../../../src/features/chat/composer/slash-search";

describe("rankFor", () => {
  const row = { title: "Secrets › Comptes Git", short: "Comptes Git", words: "connecteurs dépôt" };

  it.each([
    ["secrets › comptes git", 0],
    ["comptes git", 0],
    ["COMPTES GIT", 0],
    ["secr", 1],
    ["git com", 2],
    ["depot", 3],
    ["git dép", 3],
    ["omptes", 4],
    ["om", null],
    ["archives", null],
    ["git archives", null],
    ["?", null],
    ["", null],
  ])("ranks %j as %j", (typed, rank) => {
    expect(rankFor(typed)(row)).toBe(rank);
  });

  it("reads numbers and versions as words", () => {
    expect(wordsOf("Muse-1.5 (Q4)")).toEqual(["muse", "1.5", "q4"]);
    expect(rankFor("1.5")({ title: "Muse 1.5" })).toBe(2);
    expect(rankFor("5")({ title: "Muse 1.5" })).toBeNull();
    expect(rankFor("1.5")({ title: "Muse 105" })).toBeNull();
  });
});

describe("oneMistake", () => {
  it.each([
    ["setings", "settings"],
    ["settingss", "settings"],
    ["sattings", "settings"],
    ["setitngs", "settings"],
    ["ettings", "settings"],
    ["settings", "settings"],
  ])("accepts %j for %j", (typed, name) => {
    expect(oneMistake(typed, name)).toBe(true);
  });

  it.each([
    ["stngs", "settings"],
    ["memory", "settings"],
    ["model", "memory"],
    ["gnittes", "settings"],
  ])("refuses %j for %j", (typed, name) => {
    expect(oneMistake(typed, name)).toBe(false);
  });
});
