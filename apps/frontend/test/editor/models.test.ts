// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/models.test.ts — registre des modèles Monaco : URI stable, modèle partagé jamais réécrit, libération détachée des éditeurs, 50 cycles sans modèle restant. */
import { describe, expect, it } from "vitest";

import { ModelRegistry, pathUri } from "../../src/features/editor/models";
import type { AttachedEditors, MonacoModels } from "../../src/features/editor/models";

class Model {
  released = false;
  text: string;
  uri: string | null;
  readonly world: FakeMonaco;
  constructor(text: string, uri: string | null, world: FakeMonaco) {
    this.text = text;
    this.uri = uri;
    this.world = world;
  }
  isDisposed(): boolean {
    return this.released;
  }
  dispose(): void {
    this.released = true;
    if (this.uri) this.world.byUri.delete(this.uri);
  }
  getValue(): string {
    return this.text;
  }
}

class FakeMonaco implements MonacoModels<Model> {
  readonly byUri = new Map<string, Model>();
  created = 0;
  Uri = {
    parse: (v: string): string => {
      if (v.includes("\u0000")) throw new Error("UriError");
      return v;
    },
  };
  editor = {
    getModel: (uri: unknown): Model | null => this.byUri.get(String(uri)) ?? null,
    createModel: (text: string, _language: string, uri?: unknown): Model => {
      this.created++;
      const m = new Model(text, uri === undefined ? null : String(uri), this);
      if (uri !== undefined) this.byUri.set(String(uri), m);
      return m;
    },
  };
}

class Editor {
  model: unknown = null;
  getModel(): unknown {
    return this.model;
  }
  setModel(m: null): void {
    this.model = m;
  }
}

function registry() {
  const monaco = new FakeMonaco();
  const writes: string[] = [];
  const editors: AttachedEditors = { instance: new Editor(), instance2: new Editor(), diff: null };
  const r = new ModelRegistry<Model>({
    monaco: () => monaco,
    language: () => "plaintext",
    write: (m, t) => {
      writes.push(t);
      m.text = t;
    },
    editors: () => editors,
  });
  return { monaco, writes, editors, r };
}

describe("RegistreModeles", () => {
  it("normalise l'URI (barres en tête et doubles) et rend le même modèle pour la même clé", () => {
    expect(pathUri("//a//b.py")).toBe("/a/b.py");
    const { r, monaco } = registry();
    const m = r.ensure("/a//b.py", "x");
    expect(m).not.toBeNull();
    expect(monaco.byUri.has("personal:///a/b.py")).toBe(true);
    expect(r.ensure("/a//b.py", "autre")).toBe(m);
    expect(m?.text).toBe("x");
  });

  it("un modèle tenu par une autre graphie est partagé sans être réécrit ; un orphelin est réaligné", () => {
    const { r, writes: writes, monaco } = registry();
    const m = r.ensure("a/b.py", "tampon modifié");
    expect(r.ensure("/a/b.py", "disque")).toBe(m);
    expect(writes).toEqual([]);
    const orphan = monaco.editor.createModel("ancien", "plaintext", "personal:///c.py");
    expect(r.ensure("c.py", "nouveau")).toBe(orphan);
    expect(writes).toEqual(["nouveau"]);
  });

  it("URI refusée : repli sur une URI en mémoire", () => {
    const { r } = registry();
    const m = r.ensure("a\u0000.py", "x");
    expect(m?.uri?.startsWith("inmemory://model/")).toBe(true);
  });

  it("libérer détache le modèle des éditeurs avant de le libérer", () => {
    const { r, editors: editors } = registry();
    const m = r.ensure("a.py", "x");
    (editors.instance as Editor).model = m;
    (editors.instance2 as Editor).model = m;
    r.dispose("a.py");
    expect(m?.isDisposed()).toBe(true);
    expect(editors.instance?.getModel()).toBeNull();
    expect(editors.instance2?.getModel()).toBeNull();
    expect(r.ok("a.py")).toBe(false);
    expect(r.size).toBe(0);
  });

  it("50 cycles d'ouverture et de fermeture de 5 onglets : aucun modèle restant, ni dans le registre ni dans Monaco", () => {
    const { r, monaco } = registry();
    for (let i = 0; i < 50; i++) {
      for (let k = 0; k < 5; k++) r.ensure(`f${k}.py`, `v${i}`);
      expect(r.size).toBe(5);
      if (i % 2) r.disposeAll();
      else for (let k = 0; k < 5; k++) r.dispose(`f${k}.py`);
      expect(r.size).toBe(0);
      expect(monaco.byUri.size).toBe(0);
    }
    expect(monaco.created).toBe(250);
  });
});
