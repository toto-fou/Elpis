// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/models.ts — Monaco model registry of the editor: creation (stable URI per path), sharing an existing model, release (detached from editors, then `dispose`). */
import { log } from "../../platform/log";
import { markRaw } from "vue";

interface RegistryModel {
  isDisposed(): boolean;
  dispose(): void;
  getValue(): string;
}

interface EditorInstance {
  getModel(): unknown;
  setModel(m: null): void;
}

interface DiffEditorInstance {
  getModel(): { original: unknown; modified: unknown } | null;
  setModel(m: null): void;
}

export interface AttachedEditors {
  instance: EditorInstance | null;
  instance2: EditorInstance | null;
  diff: DiffEditorInstance | null;
}

export interface MonacoModels<M extends RegistryModel> {
  Uri: { parse(value: string): unknown };
  editor: {
    getModel(uri: unknown): M | null;
    createModel(text: string, language: string, uri?: unknown): M;
  };
}

interface RegistryDeps<M extends RegistryModel> {
  monaco(): MonacoModels<M>;
  language(path: string): string;
  write(model: M, text: string): void;
  editors(): AttachedEditors;
}

/** Shows `m` in the editor, `null` empties it, `undefined` leaves it as it is; an editor already disposed is left alone. */
export function showModel<M>(editor: { setModel(m: M | null): void } | null, m: M | null | undefined): void {
  if (m === undefined) return;
  try {
    editor?.setModel(m);
  } catch (err) {
    log.debug("[editor] editor already disposed:", err);
  }
}

/** Legacy scheme (`personal://`) kept: the URIs of models already created stay the same. */
const SCHEMA = "personal://";

/** Leading `/` and single slashes: `Uri.parse` refuses a path starting with `//`. */
export function pathUri(path: string): string {
  return (
    "/" +
    String(path)
      .replace(/^\/+/, "")
      .replace(/\/{2,}/g, "/")
  );
}

export class ModelRegistry<M extends RegistryModel> {
  /** Path (as received, not normalized) → model; read directly by the legacy scripts. */
  readonly table: Record<string, M> = {};
  readonly #deps: RegistryDeps<M>;

  constructor(deps: RegistryDeps<M>) {
    this.#deps = deps;
  }

  get size(): number {
    return Object.keys(this.table).length;
  }

  ok(path: string): boolean {
    const m = this.table[path];
    return !!m && !m.isDisposed();
  }

  /** Detaches the model from the editors that show it, then releases it. */
  dispose(path: string): void {
    const m = this.table[path];
    if (!m) return;
    try {
      const { instance, instance2, diff } = this.#deps.editors();
      if (instance && instance.getModel() === m) instance.setModel(null);
      const dm = diff ? diff.getModel() : null;
      if (diff && dm && (dm.original === m || dm.modified === m)) diff.setModel(null);
      if (instance2 && instance2.getModel() === m) instance2.setModel(null);
      if (!m.isDisposed()) m.dispose();
    } catch (err) {
      log.debug("[editor] model already disposed:", err);
    }
    delete this.table[path];
  }

  disposeAll(): void {
    for (const path of Object.keys(this.table)) this.dispose(path);
  }

  /** Model of the path, created if needed; an existing model at this URI is shared (never rewritten if it belongs to another key). */
  ensure(path: string, content?: unknown, language?: string): M | null {
    const present = this.table[path];
    if (present && present.isDisposed()) delete this.table[path];
    else if (present) return present;
    const monaco = this.#deps.monaco();
    const text = typeof content === "string" ? content : "";
    let uri: unknown;
    try {
      uri = monaco.Uri.parse(SCHEMA + pathUri(path));
    } catch {
      try {
        uri = monaco.Uri.parse(`inmemory://model/${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
      } catch (err) {
        log.warn("[editor] model uri creation failed:", err);
        return null;
      }
    }
    let existing: M | null = null;
    try {
      existing = monaco.editor.getModel(uri);
    } catch {
      existing = null;
    }
    if (existing && !existing.isDisposed()) {
      const owned = Object.keys(this.table).some((k) => k !== path && this.table[k] === existing);
      if (!owned && typeof content === "string" && existing.getValue() !== content) {
        this.#deps.write(existing, content);
      }
      this.table[path] = existing;
      return existing;
    }
    const lang = language || this.#deps.language(path);
    let model: M;
    try {
      model = monaco.editor.createModel(text, lang, uri);
    } catch {
      try {
        model = monaco.editor.createModel(text, lang);
      } catch (err) {
        log.warn("[editor] model creation failed:", err);
        return null;
      }
    }
    this.table[path] = markRaw(model);
    return model;
  }
}
