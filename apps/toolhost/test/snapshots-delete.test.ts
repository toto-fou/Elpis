// SPDX-License-Identifier: MIT
/** apps/toolhost/test/snapshots-delete.test.ts — the delete route refuses an id that is not 32 hex digits (400) before it builds any path, so a name that is not an id reaches no file (an encoded slash never reaches the route: the router answers 404). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hoteTest } from "./aides";
import type { HoteTest } from "./aides";
import { play } from "./snapshots-host";

describe("snapshot delete: the id is checked first", () => {
  let host: HoteTest;
  beforeAll(async () => {
    host = await hoteTest();
  });
  afterAll(async () => host.fermer());

  it("an id that is not 32 hex digits answers 400 and removes the file that carries that name", async () => {
    for (const id of ["short", "..%252F..%252Fx"]) {
      const got = await play(host, {
        name: id,
        flow: "delete",
        restoreId: id,
        plant: ["_snapshots/hugo/short.tar.gz", "_snapshots/hugo/short.json", "x.tar.gz"],
      });
      expect([id, got.status]).toEqual([id, 400]);
      expect(Object.values(got.planted)).toEqual([true, true, true]);
    }
  });

  it("a valid id deletes the snapshot of the account", async () => {
    const id = "a".repeat(32);
    const got = await play(host, {
      name: "valid",
      flow: "delete",
      restoreId: id,
      metas: [{ id, json: { id, ts: 1 } }],
    });
    expect(got.status).toBe(200);
    expect(got.left).toEqual([]);
  });
});
