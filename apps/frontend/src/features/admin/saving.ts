// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/saving.ts — unified saving per page: clean snapshots of the blocks, field-by-field diff, save bar, leave guard and Ctrl+S shortcut. */
import { CHEMINS_SECRETS_CONFIG } from "@elpis/contracts";

import { pendingDrafts } from "./drafts";
import { BLOCK_IDS, diffLeaves, writePath } from "./state";
import type { BaseAdmin, BlockId } from "./state";
import type { ChangedLeaf } from "./state";
import { log } from "../../platform/log";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type IdStore = BlockId | "prompt";

interface PageChange {
  store: IdStore;
  path: string;
  before: unknown;
  after: unknown;
  removed?: boolean;
}

interface Bloc {
  label: TextKey;
  snapshot(): string | null;
  save(): Promise<boolean>;
  reload(): Promise<void>;
}

const LABEL_BLOCKS: Readonly<Record<string, TextKey>> = {
  allowed: "admin:general.changes.blocks.allowed",
};

const isBlockReversible = (c: PageChange): boolean =>
  c.store === "config" ||
  c.store === "compression" ||
  c.store === "allowed" ||
  c.store === "agents" ||
  c.store === "routines" ||
  c.store === "audit" ||
  (c.store === "exec" && !/^network_profiles/.test(c.path));

const RE_SECRET_KEY = /(^|[_-])(api_?key(_enc)?|encryption_key|token|secret|password|passwd|jeton)$/iu;

/** Secret of the server-shared list, or a last segment naming one (`voice.stt.token`): its value is never shown; `max_tokens` is not one. */
const isSecretKey = (path: string): boolean =>
  (CHEMINS_SECRETS_CONFIG as readonly string[]).includes(path) ||
  RE_SECRET_KEY.test(path.split(".").pop() ?? "");

export function createSaving(b: BaseAdmin) {
  const { vue, ctx, e, nav, links } = b;
  const { computed, ref } = vue;

  /** Blocks saved by a page bar, with their read, write and reload. */
  const BLOCKS: Record<BlockId, Bloc> = {
    config: {
      label: "admin:general.changes.blocks.settings",
      snapshot: () => (e.configForm.value ? JSON.stringify(e.configForm.value) : null),
      save: () => links.saveConfigStore(),
      reload: () => {
        e.adminPristine.value.config = null;
        return links.loadAdminConfig("main");
      },
    },
    compression: {
      label: "admin:general.changes.blocks.compression",
      snapshot: () => (e.compressionCfg.value ? JSON.stringify(e.compressionCfg.value) : null),
      save: () => links.saveCompressionCfg(),
      reload: () => links.loadCompressionCfg(),
    },
    allowed: {
      label: "admin:general.changes.blocks.allowed_lower",
      snapshot: () => JSON.stringify(e.admLlmAllowed.value || []),
      save: () => links.saveAdmAllowed(),
      reload: () => links.loadAdminLlmConnectors(),
    },
    exec: {
      label: "admin:general.changes.blocks.sandbox",
      snapshot: () => (e.execConfig.value ? JSON.stringify(links.execConfigPayload()) : null),
      save: () => links.saveExecConfig(),
      reload: () => links.loadExecConfig(),
    },
    agents: {
      label: "admin:general.changes.blocks.subagents",
      snapshot: () => JSON.stringify(e.agentsConfig.value),
      save: () => links.saveAgentsConfig(),
      reload: () => links.loadAgentsConfig(),
    },
    routines: {
      label: "admin:general.changes.blocks.routines",
      snapshot: () => JSON.stringify(e.routinesConfig.value),
      save: () => links.saveRoutinesConfig(),
      reload: () => links.loadRoutinesConfig(),
    },
    audit: {
      label: "admin:general.changes.blocks.logging",
      snapshot: () => (e.auditForm.value ? JSON.stringify(e.auditForm.value) : null),
      save: () => links.saveAuditSettings(),
      reload: () => {
        e.adminPristine.value.audit = null;
        return links.loadAuditStatus();
      },
    },
  };

  const BLOCKS_BY_PAGE: Readonly<Record<string, readonly string[]>> = Object.freeze(
    Object.fromEntries(
      Object.values(nav.pages)
        .filter((p) => p.stores.length)
        .map((p) => [p.id, p.stores]),
    ),
  );
  const blocksOf = (page: string): BlockId[] =>
    (BLOCKS_BY_PAGE[page] ?? []).filter((id): id is BlockId => (BLOCK_IDS as readonly string[]).includes(id));

  function storeSnapshot(id: BlockId): string | null {
    try {
      return BLOCKS[id].snapshot();
    } catch (err) {
      log.warn("[admin-enregistrement] snapshot failed for " + id, err);
      return null;
    }
  }
  function markAdminStoreClean(id: BlockId): void {
    e.adminPristine.value[id] = storeSnapshot(id);
  }

  /** Changed rows of the open page; the snapshot is read before the reference test to keep the dependency. */
  const adminPageChanges = computed<PageChange[]>(() => {
    const out: PageChange[] = [];
    for (const id of blocksOf(e.adminTab.value)) {
      const snap = storeSnapshot(id);
      const base = e.adminPristine.value[id];
      if (base === null || base === undefined || snap === base) continue;
      let lines: (ChangedLeaf | { path: string; before: unknown; after: unknown })[];
      try {
        if (id === "allowed")
          lines = [
            {
              path: "allowed_provider_types",
              before: JSON.parse(base) as unknown,
              after: JSON.parse(snap ?? "[]") as unknown,
            },
          ];
        else lines = diffLeaves(JSON.parse(base), JSON.parse(snap ?? "null"));
      } catch {
        lines = [{ path: id, before: null, after: null }];
      }
      for (const r of lines) out.push({ store: id, ...r });
    }
    if (e.adminTab.value === "prompts" && e.promptsEditorDirty.value) {
      out.push({ store: "prompt", path: e.promptsSelected.value || "prompt", before: null, after: null });
    }
    return out;
  });
  const adminDirtyCount = computed(() => adminPageChanges.value.length);
  const adminDirtyStores = computed<IdStore[]>(() => [
    ...new Set(adminPageChanges.value.map((c) => c.store)),
  ]);
  const adminPageSavable = computed(
    () => blocksOf(e.adminTab.value).length > 0 || e.adminTab.value === "prompts",
  );
  const isSavingAdminPage = ref(false);

  /** Label of a change: that of the row holding the field (`data-field`), refined by the aria-label. */
  function adminChangeLabel(c: Pick<PageChange, "store" | "path">): string {
    if (c.store === "prompt") return t("admin:general.changes.prompt_label", { name: c.path });
    const fixed = LABEL_BLOCKS[c.store];
    if (fixed) return t(fixed);
    if (c.store === "exec" && /^network_profiles/.test(c.path))
      return t("admin:general.changes.network_profiles");
    try {
      const el = document.querySelector('[data-field="' + c.store + ":" + c.path + '"]');
      if (el) {
        const row = el.closest(".adm-row");
        const lbl = row?.querySelector(".adm-row__label");
        const main = lbl?.textContent?.trim() ?? "";
        const aria = (el.getAttribute("aria-label") || "").trim();
        if (main && aria && aria !== main) return main + " › " + aria;
        if (main || aria) return main || aria;
      }
    } catch (err) {
      log.debug("[admin-enregistrement] label lookup failed", err);
    }
    const last = String(c.path).split(".").pop() || c.path;
    return last.charAt(0).toUpperCase() + last.slice(1).replace(/_/g, " ");
  }

  /** Secret change: the bar says "key changed" without showing the old or new value. */
  const adminChangeSecret = (c: Pick<PageChange, "path">): boolean => isSecretKey(c.path);

  function adminChangeValue(v: unknown): string {
    if (v === undefined || v === null || v === "") return t("admin:general.changes.empty");
    if (v === true) return t("admin:fields.on");
    if (v === false) return t("admin:fields.off");
    if (Array.isArray(v))
      return v.length
        ? t("admin:general.changes.items", { count: v.length })
        : t("admin:general.changes.none");
    if (typeof v === "object") return t("admin:general.changes.modified");
    const text = String(v);
    return text.length > 42 ? text.slice(0, 41) + "…" : text;
  }

  /** Reverts one field; network profiles and prompt are restored as a whole by "Cancel". */
  function revertAdminChange(c: PageChange): void {
    if (!isBlockReversible(c)) return;
    if (c.store === "config" && e.configForm.value) writePath(e.configForm.value, c.path, c.before);
    else if (c.store === "compression" && e.compressionCfg.value)
      writePath(e.compressionCfg.value, c.path, c.before);
    else if (c.store === "allowed")
      e.admLlmAllowed.value = Array.isArray(c.before) ? [...(c.before as string[])] : [];
    else if (c.store === "exec" && e.execConfig.value) writePath(e.execConfig.value, c.path, c.before);
    else if (c.store === "agents") writePath(e.agentsConfig.value, c.path, c.before);
    else if (c.store === "routines") writePath(e.routinesConfig.value, c.path, c.before);
    else if (c.store === "audit" && e.auditForm.value) writePath(e.auditForm.value, c.path, c.before);
    void ctx.nextTick().then(() => {
      if (!adminDirtyCount.value) e.adminChangesOpen.value = false;
    });
  }

  /** Saves the changed blocks of the page, one by one (config.json first); true if all went through. */
  async function saveAdminPage(): Promise<boolean> {
    if (isSavingAdminPage.value) return false;
    const dirty = adminDirtyStores.value.slice();
    if (!dirty.length) return true;
    isSavingAdminPage.value = true;
    const failures: string[] = [];
    try {
      for (const id of dirty) {
        let ok = false;
        try {
          ok = id === "prompt" ? !!(await links.savePrompt()) : await BLOCKS[id].save();
        } catch (err) {
          log.warn("[admin-enregistrement] save failed for " + id, err);
          ok = false;
        }
        if (ok && id !== "prompt") markAdminStoreClean(id);
        if (!ok) failures.push(id === "prompt" ? "prompt" : t(BLOCKS[id].label));
      }
    } finally {
      isSavingAdminPage.value = false;
    }
    if (!failures.length) {
      ctx.showToast(t("admin:general.changes.saved"), "success");
      e.adminChangesOpen.value = false;
    } else if (failures.length === dirty.length) {
      ctx.showToast(t("admin:general.changes.save_failed", { names: failures.join(", ") }), "error");
    } else {
      ctx.showToast(t("admin:general.changes.save_partial", { names: failures.join(", ") }), "warning");
    }
    return !failures.length;
  }

  /** Discards the changes: the blocks are re-read from the server, without confirmation. */
  async function discardAdminPage(silent?: unknown): Promise<void> {
    const dirty = adminDirtyStores.value.slice();
    e.adminChangesOpen.value = false;
    if (!dirty.length) return;
    let failures = 0;
    for (const id of dirty) {
      if (id === "prompt") {
        try {
          await links.reloadPrompt();
        } catch (err) {
          log.warn("[admin-enregistrement] prompt reload failed", err);
          failures += 1;
        }
        continue;
      }
      try {
        await BLOCKS[id].reload();
      } catch (err) {
        log.warn("[admin-enregistrement] reload failed for " + id, err);
        failures += 1;
      }
      markAdminStoreClean(id);
    }
    if (failures) {
      ctx.showToast(t("admin:general.changes.reload_failed"), "error");
    } else if (silent !== true) ctx.showToast(t("admin:general.changes.discarded"));
  }

  /** Leave guard: true if the page can be left. */
  const adminDrafts = computed(() => pendingDrafts(e.adminTab.value));

  async function adminConfirmLeave(): Promise<boolean> {
    const n = adminDirtyCount.value;
    const drafts = adminDrafts.value.slice();
    if (!n && !drafts.length) return true;
    const page = nav.pages[e.adminTab.value];
    const lines: string[] = [];
    if (n) lines.push(t("admin:general.changes.pending", { count: n, page: page?.label ?? "" }));
    if (drafts.length)
      lines.push(t("admin:general.changes.draft_outside", { labels: drafts.map((x) => x.label).join(", ") }));
    const choice = await ctx.openChoice(
      t("admin:general.changes.leave_title"),
      lines.join(". ") + ".",
      [
        { id: "discard", label: t("admin:general.changes.discard"), tone: "neutral" },
        { id: "save", label: t("common:actions.save"), tone: "primary" },
      ],
      t("admin:general.changes.stay"),
    );
    if (choice === "save") {
      let ok = n ? await saveAdminPage() : true;
      for (const x of drafts) ok = (await x.save()) && ok;
      return ok;
    }
    if (choice === "discard") {
      await discardAdminPage(true);
      for (const x of drafts) x.discard();
      return true;
    }
    return false;
  }

  const adminViewActive = (): boolean => !b.refs.isAdminView || b.refs.isAdminView.value;

  function guardBeforeUnload(ev: BeforeUnloadEvent): string | undefined {
    if (!adminViewActive() || (!adminDirtyCount.value && !adminDrafts.value.length)) return undefined;
    ev.preventDefault();
    ev.returnValue = "";
    return "";
  }
  /** Ctrl+S (⌘S) saves the console page if it is changed. */
  function shortcutSave(ev: KeyboardEvent): void {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || String(ev.key).toLowerCase() !== "s") return;
    if (!adminViewActive() || !adminDirtyCount.value) return;
    ev.preventDefault();
    void saveAdminPage();
  }
  window.addEventListener("beforeunload", guardBeforeUnload);
  document.addEventListener("keydown", shortcutSave);
  const release = (): void => {
    window.removeEventListener("beforeunload", guardBeforeUnload);
    document.removeEventListener("keydown", shortcutSave);
  };

  return {
    adminDirtyStores,
    adminDirtyCount,
    adminDrafts,
    adminPageSavable,
    isSavingAdminPage,
    adminPageChanges,
    adminChangeLabel,
    adminChangeValue,
    adminChangeSecret,
    adminChangeRevertible: isBlockReversible,
    revertAdminChange,
    adminConfirmLeave,
    saveAdminPage,
    discardAdminPage,
    storeSnapshot,
    markAdminStoreClean,
    release,
  };
}
