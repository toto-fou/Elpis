// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/scenarios.test.ts — scénarios de l'éditeur : multi-onglets, modification externe rechargée, sauvegarde retardée face à une version plus récente, cycles ouverture/fermeture. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { replaceContent } from "../../src/features/editor/model-writing";
import { SaveService } from "../../src/features/editor/save-service";
import { FakeModel } from "./fake-model";

function editor() {
  const models = new Map<string, FakeModel>();
  const disk = new Map<string, string>();
  const writes: string[] = [];
  const service = new SaveService({
    read: (c) => {
      const m = models.get(c);
      return m && !m.released ? { text: m.getValue(), version: m.operations } : null;
    },
    write: (c, t) => {
      writes.push(`${c}=${t}`);
      disk.set(c, t);
      return Promise.resolve(true);
    },
    saved: () => undefined,
  });
  const open = (c: string, t: string): FakeModel => {
    const m = new FakeModel(t);
    models.set(c, m);
    return m;
  };
  const close = (c: string): void => {
    const m = models.get(c);
    if (m) m.released = true;
    models.delete(c);
    service.forget(c);
  };
  return { models, disk, writes, service, open, close };
}

describe("scénarios de l'éditeur", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("multi-onglets : chaque frappe retardée écrit son propre fichier, même après changement d'onglet", async () => {
    const e = editor();
    const a = e.open("a.py", "a");
    const b = e.open("b.py", "b");
    replaceContent(a, "a1");
    e.service.schedule("left", "a.py", 30_000);
    replaceContent(b, "b1");
    await e.service.flush("left");
    e.service.schedule("left", "b.py", 30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(e.writes).toEqual(["a.py=a1", "b.py=b1"]);
  });

  it("modification externe rechargée par opérations d'édition : la sauvegarde retardée n'écrit jamais l'ancien tampon", async () => {
    const e = editor();
    const a = e.open("a.py", "v1");
    replaceContent(a, "v2");
    await e.service.save("a.py");
    e.service.schedule("left", "a.py", 30_000);
    replaceContent(a, "disque externe");
    expect(a.setValues).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(e.disk.get("a.py")).toBe("disque externe");
    await expect(e.service.save("a.py")).resolves.toBe("up-to-date");
  });

  it("cycles ouverture/fermeture : un fichier fermé n'a plus de retard ni d'état, sa réouverture écrit à nouveau", async () => {
    const e = editor();
    for (let n = 0; n < 5; n++) {
      const m = e.open("a.py", "x");
      replaceContent(m, "x" + n);
      e.service.schedule("left", "a.py", 30_000);
      e.close("a.py");
      expect(e.service.delayedPath("left")).toBeNull();
    }
    expect(vi.getTimerCount()).toBe(0);
    const m = e.open("a.py", "y");
    replaceContent(m, "y1");
    await expect(e.service.save("a.py")).resolves.toBe("saved");
    expect(e.writes).toEqual(["a.py=y1"]);
  });
});
