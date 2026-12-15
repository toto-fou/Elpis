// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/server-list.test.ts — liste des menus du composeur : une lecture en échec ne la laisse pas inconnue (pas de squelette sans fin), garde l'ancienne liste ; un premier échec est relu au prochain appel. */
import { describe, expect, it, vi } from "vitest";

import { COMPTE_B, sessionDeTest } from "../../aides";
import { serverList } from "../../../src/features/chat/composer/server-list";

describe("serverList", () => {
  it("lecture en échec : liste vide si inconnue (relue au prochain appel), ancienne liste gardée sinon", async () => {
    const reponses: (string[] | null | Error)[] = [null, ["a"], new Error("réseau"), ["b"]];
    let lectures = 0;
    const l = serverList<string>("essai:changed", async () => {
      const r = reponses[lectures++];
      if (r instanceof Error) throw r;
      return r ?? null;
    });
    expect(l.items.value).toBeNull();
    await l.load();
    expect(l.items.value).toEqual([]);
    await l.load();
    expect(l.items.value).toEqual(["a"]);
    await l.load(true);
    expect(l.items.value).toEqual(["a"]);
    await l.load(true);
    expect([l.items.value, lectures]).toEqual([["b"], 4]);
  });

  it("reports a failing read once, until a read succeeds again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reponses: (string[] | null | Error)[] = [null, new Error("network"), ["a"], null];
    let reads = 0;
    let reports = 0;
    const l = serverList<string>(
      "report:changed",
      async () => {
        const r = reponses[reads++];
        if (r instanceof Error) throw r;
        return r ?? null;
      },
      () => reports++,
    );
    await l.load(true);
    await l.load(true);
    expect(reports).toBe(1);
    await l.load(true);
    await l.load(true);
    expect(reports).toBe(2);
  });

  it("does not report a failing read once the user is gone", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const session = sessionDeTest();
    let reports = 0;
    const l = serverList<string>(
      "session:changed",
      async () => {
        session.end("expired");
        return null;
      },
      () => reports++,
      session,
    );
    await l.load(true);
    expect(reports).toBe(0);
  });

  it("a session change drops the list and its cache: the next account's load sends a request", async () => {
    const session = sessionDeTest();
    const reads: string[] = [];
    const l = serverList<string>(
      "account:changed",
      async () => {
        const name = session.account?.username ?? "";
        reads.push(name);
        return [name + "-item"];
      },
      undefined,
      session,
    );
    expect(await l.load()).toEqual(["alice-item"]);
    session.end("logout");
    expect(l.items.value).toBeNull();
    session.open(COMPTE_B);
    expect(await l.load()).toEqual(["bob-item"]);
    expect(reads).toEqual(["alice", "bob"]);
  });

  it("an answer that lands after a session change is neither stored nor returned", async () => {
    const session = sessionDeTest();
    const pending: ((list: string[] | null) => void)[] = [];
    const l = serverList<string>(
      "late:changed",
      () => new Promise<string[] | null>((resolve) => pending.push(resolve)),
      undefined,
      session,
    );
    const first = l.load();
    session.end("logout");
    session.open(COMPTE_B);
    const second = l.load();
    expect(pending).toHaveLength(2);
    pending[0]?.(["alice-item"]);
    pending[1]?.(["bob-item"]);
    expect(await first).not.toContain("alice-item");
    expect(await second).toEqual(["bob-item"]);
    expect(l.items.value).toEqual(["bob-item"]);
  });
});
