// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/save-service.test.ts — service de sauvegarde : fichier d'origine, écritures sérialisées, aucune version ancienne n'écrase une plus récente. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SaveService } from "../../src/features/editor/save-service";
import type { SaveServiceDeps, SaveSnapshot } from "../../src/features/editor/save-service";

interface Pending {
  path: string;
  text: string;
  settle(ok: boolean): void;
}

function harness() {
  const contents = new Map<string, SaveSnapshot>();
  const disk = new Map<string, string>();
  const pendings: Pending[] = [];
  const own: [string, number][] = [];
  const deps: SaveServiceDeps = {
    read: (c) => contents.get(c) ?? null,
    write: (path, text) =>
      new Promise<boolean>((resolve) => {
        pendings.push({
          path,
          text,
          settle: (ok) => {
            if (ok) disk.set(path, text);
            resolve(ok);
          },
        });
      }),
    saved: (c, v) => own.push([c, v]),
  };
  const typeText = (path: string, text: string): void => {
    contents.set(path, { text, version: (contents.get(path)?.version ?? 0) + 1 });
  };
  return { service: new SaveService(deps), contents, disk, pendings, own, typeText };
}

describe("sauvegarde retardée", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("cible le fichier d'origine même après un changement d'onglet", async () => {
    const b = harness();
    b.typeText("a.py", "A1");
    b.typeText("b.py", "B1");
    b.service.schedule("gauche", "a.py", 30_000);
    vi.advanceTimersByTime(30_000);
    expect(b.pendings.map((a) => a.path)).toEqual(["a.py"]);
    b.pendings[0]?.settle(true);
    await vi.runAllTimersAsync();
    expect(b.disk.get("a.py")).toBe("A1");
    expect(b.disk.has("b.py")).toBe(false);
  });

  it("vider sauve l'onglet quitté puis annule le retard", async () => {
    const b = harness();
    b.typeText("a.py", "A1");
    b.service.schedule("gauche", "a.py", 60_000);
    const issue = b.service.flush("gauche");
    expect(b.service.delayedPath("gauche")).toBeNull();
    b.pendings[0]?.settle(true);
    await expect(issue).resolves.toBe("saved");
    vi.advanceTimersByTime(60_000);
    expect(b.pendings).toHaveLength(1);
    expect(b.service.flush("gauche")).toBeNull();
  });

  it("une frappe reprogramme le retard (anti-rebond) et un délai nul n'en pose pas", () => {
    const b = harness();
    b.typeText("a.py", "A1");
    b.service.schedule("gauche", "a.py", 30_000);
    vi.advanceTimersByTime(20_000);
    b.service.schedule("gauche", "a.py", 30_000);
    vi.advanceTimersByTime(20_000);
    expect(b.pendings).toHaveLength(0);
    b.service.schedule("gauche", "a.py", 0);
    vi.advanceTimersByTime(60_000);
    expect(b.pendings).toHaveLength(0);
  });

  it("les panneaux ont des retards indépendants", () => {
    const b = harness();
    b.typeText("a.py", "A1");
    b.typeText("b.py", "B1");
    b.service.schedule("gauche", "a.py", 30_000);
    b.service.schedule("droite", "b.py", 30_000);
    vi.advanceTimersByTime(30_000);
    expect(b.pendings.map((a) => a.path).sort()).toEqual(["a.py", "b.py"]);
  });
});

describe("écritures concurrentes", () => {
  it("une demande pendant une écriture repart après elle avec le contenu le plus récent", async () => {
    const b = harness();
    b.typeText("a.py", "v1");
    const first = b.service.save("a.py");
    b.typeText("a.py", "v2");
    const second = b.service.save("a.py");
    const third = b.service.save("a.py");
    expect(third).toBe(second);
    expect(b.pendings).toHaveLength(1);
    b.pendings[0]?.settle(true);
    await expect(first).resolves.toBe("saved");
    await Promise.resolve();
    expect(b.pendings[1]?.text).toBe("v2");
    b.pendings[1]?.settle(true);
    await expect(second).resolves.toBe("saved");
    expect(b.disk.get("a.py")).toBe("v2");
    expect(b.own).toEqual([
      ["a.py", 1],
      ["a.py", 2],
    ]);
  });

  it("une sauvegarde retardée n'écrase pas une version plus récente déjà écrite", async () => {
    const b = harness();
    b.typeText("a.py", "v1");
    b.typeText("a.py", "v2");
    const p = b.service.save("a.py");
    b.pendings[0]?.settle(true);
    await p;
    b.contents.set("a.py", { text: "v1", version: 1 });
    await expect(b.service.save("a.py")).resolves.toBe("up-to-date");
    expect(b.pendings).toHaveLength(1);
    expect(b.disk.get("a.py")).toBe("v2");
  });

  it("un échec ne marque pas le fichier propre et laisse réessayer", async () => {
    const b = harness();
    b.typeText("a.py", "v1");
    const p = b.service.save("a.py");
    b.pendings[0]?.settle(false);
    await expect(p).resolves.toBe("failed");
    expect(b.own).toEqual([]);
    const q = b.service.save("a.py");
    b.pendings[1]?.settle(true);
    await expect(q).resolves.toBe("saved");
  });

  it("une écriture qui lève est rendue en échec", async () => {
    const service = new SaveService({
      read: () => ({ text: "x", version: 1 }),
      write: () => Promise.reject(new Error("réseau")),
      saved: () => undefined,
    });
    await expect(service.save("a.py")).resolves.toBe("failed");
  });

  it("fichier sans modèle : absent ; oublier rouvre l'écriture après un rechargement", async () => {
    const b = harness();
    await expect(b.service.save("x.py")).resolves.toBe("absent");
    b.typeText("a.py", "v1");
    const p = b.service.save("a.py");
    b.pendings[0]?.settle(true);
    await p;
    b.service.forget("a.py");
    b.contents.set("a.py", { text: "rechargé", version: 1 });
    const q = b.service.save("a.py");
    b.pendings[1]?.settle(true);
    await expect(q).resolves.toBe("saved");
    expect(b.disk.get("a.py")).toBe("rechargé");
  });
});

describe("options et échéances", () => {
  it("un geste explicite en file l'emporte : silencieux ET, force OU, et n'est jamais sauté", async () => {
    const views: { silent: boolean; force: boolean }[] = [];
    let settle: (ok: boolean) => void = () => undefined;
    const service = new SaveService({
      read: () => ({ text: "x", version: 1 }),
      write: (_c, _t, o) =>
        new Promise<boolean>((r) => {
          views.push({ silent: o.silent, force: o.force });
          settle = r;
        }),
      saved: () => undefined,
    });
    const first = service.save("a.py");
    expect(service.inProgress("a.py")).toBe(true);
    const second = service.save("a.py", { silent: true, force: false });
    expect(service.save("a.py", { silent: false, force: true })).toBe(second);
    settle(true);
    await first;
    await Promise.resolve();
    settle(true);
    await expect(second).resolves.toBe("saved");
    expect(views).toEqual([
      { silent: true, force: false },
      { silent: false, force: true },
    ]);
    expect(service.inProgress("a.py")).toBe(false);
  });

  it("l'échéance d'un retard passe par la garde de l'éditeur, avec le chemin d'origine", async () => {
    vi.useFakeTimers();
    try {
      const deadlines: string[] = [];
      const service = new SaveService({
        read: () => null,
        write: () => Promise.resolve(true),
        saved: () => undefined,
        due: (c) => {
          deadlines.push(c);
          return Promise.reject(new Error("refus"));
        },
      });
      service.schedule("gauche", "a.py", 1_000);
      service.schedule("droite", "b.py", 1_000);
      await expect(service.flush("droite")).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(deadlines).toEqual(["b.py", "a.py"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("libération des retards", () => {
  it("annulerRetards : aucun retard ne tire après la libération de l'éditeur", async () => {
    vi.useFakeTimers();
    try {
      const written: string[] = [];
      const s = new SaveService({
        read: () => ({ text: "x", version: 1 }),
        write: (c) => {
          written.push(c);
          return Promise.resolve(true);
        },
        saved: () => undefined,
      });
      s.schedule("left", "a.py", 1000);
      s.schedule("right", "b.py", 1000);
      s.cancelDelays();
      await vi.advanceTimersByTimeAsync(2000);
      expect(written).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
