// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/rescue.ts — unsaved buffers set aside per account at session end (or editor disable), offered at the next opening; saving goes through the usual disk precondition. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { watch } from "vue";
import type { Ref } from "vue";

const PREFIX = "elpis.editor.rescue.";
const MAX_CHARS = 3 * 1024 * 1024;

interface RescueBuffer {
  path: string;
  content: string;
  sha: string | null;
  mtime: number | null;
  bom: boolean;
  ts: number;
}

interface TextModel {
  getValue(): string;
}

interface RescueRefs<Model extends TextModel = TextModel> {
  user: Ref<{ username?: string; [key: string]: unknown } | null>;
  openTabs: Ref<Array<{ path: string }>>;
  activeTabPath: Ref<string | null>;
  isEditorDirty: Ref<boolean>;
  readonly models: { ok(path: string): boolean; table: Record<string, Model> };
  readonly fileShas: Record<string, string>;
  readonly fileMtimes: Ref<Record<string, number>>;
  readonly fileFormats: Record<string, { bom: boolean }>;
}

interface RescueCallbacks<Model extends TextModel = TextModel> {
  isDirty(path: string): boolean;
  readOnly(path: string): boolean;
  openFile(path: string): Promise<unknown>;
  minimalEdit(model: Model, old: string, next: string): unknown;
  setBase(path: string, mtime: number | null, sha: string | null): void;
  confirm(title: string, text: string): Promise<boolean>;
  refreshDirty(): void;
  toast(message: string, type?: string): void;
}

function readList(key: string): unknown[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch (err) {
    log.warn("[editor] recovery buffers unreadable:", errName(err));
    return [];
  }
}

const rescueFailedMessage = (): string => t("editor:rescue.failed");

interface RescueResult {
  /** Buffers copied to local storage. */
  readonly saved: number;
  /** Paths of modified buffers that could not be copied (too large or storage refused). */
  readonly failed: string[];
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : "error";
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (err) {
    log.debug("[editor] recovery key not removed:", errName(err));
  }
}

function isBuffer(x: unknown): x is RescueBuffer {
  const t = x as Partial<RescueBuffer> | null;
  return !!t && typeof t.path === "string" && typeof t.content === "string";
}

export function setupEditorRescue<Model extends TextModel>(
  refs: RescueRefs<Model>,
  r: RescueCallbacks<Model>,
) {
  let owner: string | null = null;
  let verified = false;
  watch(
    () => refs.user.value && refs.user.value.username,
    (u) => {
      if (u) {
        owner = u;
        verified = false;
      }
    },
    { immediate: true },
  );

  /** Copies the modified tabs (3 MB at most) under the account key, with the disk base they rest on. */
  function rescueDirtyBuffers(): RescueResult {
    const account = owner;
    const failed: string[] = [];
    let saved = 0;
    if (!account) return { saved, failed };
    const buffers: RescueBuffer[] = [];
    let total = 0;
    for (const t of refs.openTabs.value) {
      const p = t.path;
      const m = refs.models.table[p];
      if (!m || !refs.models.ok(p) || r.readOnly(p) || !r.isDirty(p)) continue;
      const content = m.getValue();
      if (total + content.length > MAX_CHARS) {
        failed.push(p);
        continue;
      }
      total += content.length;
      const mt = refs.fileMtimes.value[p];
      buffers.push({
        path: p,
        content,
        sha: refs.fileShas[p] || null,
        mtime: typeof mt === "number" ? mt : null,
        bom: !!refs.fileFormats[p]?.bom,
        ts: Date.now(),
      });
    }
    if (buffers.length) {
      const key = PREFIX + account;
      const kept = readList(key).filter((x) => !buffers.some((i) => isBuffer(x) && i.path === x.path));
      saved = writeBuffers(key, kept, buffers, failed);
      if (saved) verified = false;
    }
    if (failed.length) r.toast(rescueFailedMessage(), "error");
    return { saved, failed };
  }

  /** Writes what fits, buffer by buffer when the whole set is refused; the paths left out go to `failures`. */
  function writeBuffers(key: string, kept: unknown[], buffers: RescueBuffer[], failures: string[]): number {
    try {
      localStorage.setItem(key, JSON.stringify(kept.concat(buffers)));
      return buffers.length;
    } catch (err) {
      log.warn("[editor] recovery buffers not stored as a whole:", errName(err));
    }
    const stored: RescueBuffer[] = [];
    for (const t of buffers) {
      try {
        localStorage.setItem(key, JSON.stringify(kept.concat(stored, [t])));
        stored.push(t);
      } catch (err) {
        log.warn("[editor] recovery buffer not stored:", errName(err));
        failures.push(t.path);
      }
    }
    return stored.length;
  }

  /** On opening by the same account: a single restore offer (key removed after refusal or full restore). */
  async function _maybeRestoreRescued(): Promise<void> {
    if (verified || !owner || !refs.user.value) return;
    verified = true;
    const key = PREFIX + owner;
    const buffers = readList(key);
    if (!buffers.length) return;
    const names = buffers.map((i) => (isBuffer(i) ? (i.path.split("/").pop() ?? i.path) : "?")).join(", ");
    const ok = await r.confirm(
      t("editor:rescue.title"),
      t("editor:rescue.text", { count: buffers.length, names }),
    );
    if (!ok) {
      removeKey(key);
      return;
    }
    let n = 0;
    const remaining: unknown[] = [];
    for (const it of buffers) {
      if (!isBuffer(it)) continue;
      try {
        await r.openFile(it.path);
      } catch (err) {
        log.warn("[editor] recovered file could not be opened:", errName(err));
        remaining.push(it);
        continue;
      }
      const m = refs.models.table[it.path];
      if (!m || !refs.models.ok(it.path)) {
        remaining.push(it);
        continue;
      }
      if (m.getValue() !== it.content && r.minimalEdit(m, m.getValue(), it.content) === false) {
        remaining.push(it);
        continue;
      }
      // Base = the disk version these changes rest on: a disk changed since gives a conflict.
      r.setBase(it.path, it.mtime, it.sha);
      const f = refs.fileFormats[it.path];
      if (f) f.bom = !!it.bom;
      n++;
    }
    // The key is removed only after a successful restore: what could not be restored stays offered.
    if (remaining.length) {
      try {
        localStorage.setItem(key, JSON.stringify(remaining));
      } catch (err) {
        log.warn("[editor] unrestored buffers not kept:", errName(err));
      }
      r.toast(t("editor:rescue.not_restored", { count: remaining.length }), "error");
    } else removeKey(key);
    r.refreshDirty();
    if (refs.activeTabPath.value) refs.isEditorDirty.value = r.isDirty(refs.activeTabPath.value);
    if (n) r.toast(t("editor:rescue.restored", { count: n }));
  }

  return { rescueDirtyBuffers, _maybeRestoreRescued };
}
