// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/tab-memory.ts — tabs remembered per account (paths, active, pinned, positions): grouped write, restore at first opening, deferred reopening after a transient failure, stack of closed tabs (Ctrl+Shift+T). */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { nextTick, watch } from "vue";
import type { Ref } from "vue";

interface MemoryTab {
  path: string;
  name: string;
  pinned?: boolean;
  [key: string]: unknown;
}

interface TabPosition {
  line: number;
  col: number;
  top: number;
}

interface ViewState {
  cursorState?: Array<{
    position?: { lineNumber: number; column: number };
    selectionStart?: { lineNumber: number; column: number };
  }>;
  viewState?: { scrollTop?: number };
}

interface TabsData {
  paths: string[];
  active: string | null;
  pinned?: string[];
  positions?: Record<string, TabPosition>;
}

interface MemoryRefs {
  openTabs: Ref<MemoryTab[]>;
  activeTabPath: Ref<string | null>;
  settings: Ref<{ editor_persist_tabs?: boolean; enable_editor?: boolean; [key: string]: unknown } | null>;
  user: Ref<{ id?: unknown; [key: string]: unknown } | null>;
  showEditor: Ref<boolean>;
  readonly monacoRef: { instance: { getModel(): unknown; saveViewState(): unknown } | null };
  readonly models: Record<string, unknown>;
  readonly tabViewStates: Record<string, unknown>;
  readonly openTransientFail: Set<string>;
}

interface MemoryCallbacks {
  openFile(path: string, force: boolean, opts?: { quiet: boolean }): Promise<unknown>;
  switchTab(path: string): Promise<unknown>;
  viewMode(path: string): string;
  toast(message: string, type?: string): void;
}

const MAX_CLOSED = 20;
const baseName = (p: string): string => p.split("/").pop() ?? p;

export function setupEditorTabMemory(refs: MemoryRefs, r: MemoryCallbacks) {
  const { openTabs, activeTabPath, settings, user } = refs;

  /** Key per account (legacy `personal` suffix, kept so tabs already remembered are not lost). */
  function _tabsStorageKey(): string {
    const uid = (user.value && user.value.id) || "anon";
    return `elpis.tabs.v2.${String(uid)}.personal`;
  }
  /** On by default; settings not loaded yet = on (a purge on a transient value would erase the session). */
  function _tabsPersistEnabled(): boolean {
    return !!(settings.value && settings.value.editor_persist_tabs !== false);
  }

  /** Cursor and scroll: read from the editor for the active tab, else from the view-state cache. */
  function _tabPosition(path: string): TabPosition | null {
    try {
      const ed = refs.monacoRef.instance;
      let vs: ViewState | null | undefined = null;
      if (path === activeTabPath.value && ed && ed.getModel() === refs.models[path]) {
        vs = ed.saveViewState() as ViewState | null;
      } else {
        vs = refs.tabViewStates[path] as ViewState | undefined;
      }
      const c = vs?.cursorState?.[0];
      const pos = c ? c.position || c.selectionStart : null;
      if (!vs || !pos) return null;
      return { line: pos.lineNumber, col: pos.column, top: vs.viewState?.scrollTop || 0 };
    } catch (err) {
      log.debug("[editor] view position unreadable:", err);
      return null;
    }
  }
  /** Positions restored at startup, applied at first display. */
  const _pendingPositions: Record<string, TabPosition> = Object.create(null) as Record<string, TabPosition>;
  // Tabs whose reopening failed for a transient cause: kept in the remembered session.
  let deferred: string[] = [];
  let writeTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRestored: unknown = null;

  function _buildTabsData(): TabsData {
    const positions: Record<string, TabPosition> = {};
    for (const t of openTabs.value) {
      const pos = _tabPosition(t.path) || _pendingPositions[t.path];
      if (pos) positions[t.path] = pos;
    }
    const open = openTabs.value.map((t) => t.path);
    return {
      paths: open.concat(deferred.filter((p) => !open.includes(p))),
      active: activeTabPath.value || null,
      pinned: openTabs.value.filter((t) => t.pinned).map((t) => t.path),
      positions,
    };
  }
  function writeTabs(key: string, data: TabsData): void {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch (err) {
      log.warnThrottled("editor:open tabs not persisted", "[editor] open tabs not persisted:", err);
    }
  }
  /** Grouped write (150 ms): data and key captured at scheduling (the key followed the current account at firing time). */
  function _schedulePersistTabs(): void {
    if (!_tabsPersistEnabled()) {
      try {
        localStorage.removeItem(_tabsStorageKey());
      } catch (err) {
        log.debug("[editor] tabs key not removed:", err);
      }
      return;
    }
    const data = _buildTabsData();
    const key = _tabsStorageKey();
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      writeTimer = null;
      writeTabs(key, data);
    }, 150);
  }
  watch(openTabs, _schedulePersistTabs, { deep: true });
  watch(activeTabPath, _schedulePersistTabs);

  function cancelResume(): void {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = null;
  }
  function scheduleResume(attempt: number, ms: number): void {
    cancelResume();
    const uid = user.value?.id;
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      // Another account in the meantime: its tabs are not those of the previous one.
      if (user.value?.id !== uid) return;
      void _retryDeferredTabs(attempt);
    }, ms);
  }

  async function _retryDeferredTabs(attempt: number): Promise<void> {
    if (!deferred.length) return;
    const guard = activeTabPath.value;
    for (const p of deferred.slice()) {
      if (openTabs.value.some((t) => t.path === p)) continue;
      try {
        await r.openFile(p, false, { quiet: true });
      } catch (err) {
        log.debug("[editor] deferred tab reopen failed:", err);
      }
    }
    deferred = deferred.filter(
      (p) => !openTabs.value.some((t) => t.path === p) && refs.openTransientFail.has(p),
    );
    // The reopening does not steal the tab being worked on.
    if (guard && guard !== activeTabPath.value && openTabs.value.some((t) => t.path === guard)) {
      try {
        await r.switchTab(guard);
      } catch (err) {
        log.debug("[editor] tab switch skipped:", err);
      }
    }
    _schedulePersistTabs();
    if (deferred.length && attempt < 4) {
      scheduleResume(attempt + 1, 5000 * attempt);
    } else if (deferred.length) {
      r.toast(t("editor:memory.reopen_failed", { names: deferred.map(baseName).join(", ") }), "warning");
      deferred = [];
      _schedulePersistTabs();
    }
  }

  /** The account's remembered tabs; null when there is none to bring back. */
  function savedTabs(): (Partial<TabsData> & { paths: string[] }) | null {
    let saved: Partial<TabsData> | null;
    try {
      const raw = localStorage.getItem(_tabsStorageKey());
      if (!raw) return null;
      saved = JSON.parse(raw) as Partial<TabsData> | null;
    } catch (err) {
      log.warn("[editor] saved tabs unreadable:", err instanceof Error ? err.name : "error");
      return null;
    }
    if (!saved || !Array.isArray(saved.paths)) return null;
    const paths = saved.paths.filter((p): p is string => typeof p === "string");
    return paths.length ? { ...saved, paths } : null;
  }

  /** True if showing the editor shows a file: one open, or remembered. */
  const hasTabs = (): boolean => openTabs.value.length > 0 || (_tabsPersistEnabled() && savedTabs() !== null);

  /** Reopens the account's remembered tabs, in series; duplicates already open (by the assistant) are skipped. */
  async function restoreTabsFromStorage(): Promise<void> {
    if (!user.value || !user.value.id) return;
    if (!_tabsPersistEnabled()) {
      try {
        localStorage.removeItem(_tabsStorageKey());
      } catch (err) {
        log.debug("[editor] tabs key not removed:", err);
      }
      return;
    }
    const saved = savedTabs();
    if (!saved) return;
    const pathList = saved.paths;
    if (saved.positions && typeof saved.positions === "object") {
      for (const [p, pos] of Object.entries(saved.positions)) {
        if (pos && pos.line > 0) _pendingPositions[p] = pos;
      }
    }
    // Each opening makes its tab active: the remembered active one is shown if there was none before the restore.
    const activeBefore = activeTabPath.value;
    for (const p of pathList) {
      if (openTabs.value.some((t) => t.path === p)) continue;
      // Office preview: tab only, the conversion will wait for its activation.
      if (r.viewMode(p) === "office") {
        openTabs.value.push({ path: p, name: baseName(p) });
        continue;
      }
      try {
        await r.openFile(p, false, { quiet: true });
      } catch (err) {
        log.debug("[editor] saved tab could not be reopened:", err);
      }
    }
    deferred = pathList.filter(
      (p) => !openTabs.value.some((t) => t.path === p) && refs.openTransientFail.has(p),
    );
    if (deferred.length) {
      r.toast(t("editor:memory.tabs_waiting", { count: deferred.length }), "info");
      scheduleResume(1, 4000);
    }
    // Immediate purge of dead paths (404): never asked again on the next openings.
    const alive = new Set(openTabs.value.map((t) => t.path));
    const survivors = pathList.filter((p) => alive.has(p) || deferred.includes(p));
    if (Array.isArray(saved.pinned) && saved.pinned.length) {
      const pinnedSet = new Set(saved.pinned);
      const tabs = openTabs.value.map((t) => (pinnedSet.has(t.path) ? { ...t, pinned: true } : t));
      openTabs.value = tabs.filter((t) => t.pinned).concat(tabs.filter((t) => !t.pinned));
    }
    if (survivors.length !== pathList.length) {
      writeTabs(_tabsStorageKey(), {
        paths: survivors,
        active: saved.active && alive.has(saved.active) ? saved.active : null,
      });
    }
    if (saved.active && alive.has(saved.active) && !activeBefore && activeTabPath.value !== saved.active) {
      try {
        await r.switchTab(saved.active);
      } catch (err) {
        log.debug("[editor] tab switch skipped:", err);
      }
    }
  }

  // First opening of the editor by an account: its tabs are restored; an account change cancels the retries.
  watch(
    () => [refs.showEditor.value, user.value && user.value.id] as const,
    async ([visible, uid], prev) => {
      if (prev && prev[1] !== uid) {
        cancelResume();
        deferred = [];
      }
      if (visible && uid && uid !== lastRestored) {
        lastRestored = uid;
        await nextTick();
        await restoreTabsFromStorage();
      }
    },
  );

  /** Final write when the page closes, only after this account's restore (otherwise an empty list would overwrite it). */
  function writeBeforeClose(): void {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = null;
    const uid = user.value?.id;
    if (_tabsPersistEnabled() && uid && (openTabs.value.length || lastRestored === uid)) {
      writeTabs(_tabsStorageKey(), _buildTabsData());
    }
  }

  // Stack of closed tabs (LIFO, 20 at most), fed by the disappearances from `openTabs`.
  const closed: Array<{ path: string; name: string }> = [];
  let previous: string[] = [];
  watch(
    openTabs,
    (cur) => {
      const current = cur.map((t) => t.path);
      for (const p of previous) {
        if (current.includes(p)) continue;
        closed.push({ path: p, name: baseName(p) });
        if (closed.length > MAX_CLOSED) closed.shift();
      }
      previous = current.slice();
    },
    { deep: true },
  );
  async function reopenLastClosed(): Promise<void> {
    while (closed.length > 0) {
      const last = closed.pop() as { path: string };
      if (openTabs.value.some((t) => t.path === last.path)) continue;
      try {
        await r.openFile(last.path, false);
        return;
      } catch (err) {
        log.debug("[editor] closed tab could not be reopened:", err);
      }
    }
    r.toast(t("editor:memory.nothing_to_reopen"));
  }

  /** Write and resume timers cancelled (logout, release). */
  function disposeMemory(): void {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = null;
    cancelResume();
    deferred = [];
  }

  return {
    _tabsStorageKey,
    _tabsPersistEnabled,
    _pendingPositions,
    _buildTabsData,
    _schedulePersistTabs,
    hasTabs,
    restoreTabsFromStorage,
    writeBeforeClose,
    reopenLastClosed,
    disposeMemory,
  };
}
