// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/saving.ts — save bar of a page: its changed settings, one line each whatever they write, the way back of each, the guard on leaving and Ctrl+S. */
import { CHEMINS_SECRETS_CONFIG } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { pendingDrafts } from "./drafts";
import { whileBusy } from "./failure";
import { NEW_ROW } from "./form-list";
import { SETUP_PAGES } from "./overview";
import { promptName } from "./prompts";
import { settingAt, settingName } from "./settings";
import type { Setting } from "./settings";
import type { Settings } from "./settings/values";
import { diffLeaves, documentOf, writePath } from "./state";
import type { BaseAdmin, BlockId, ChangedLeaf, Saved } from "./state";

/** One line of the bar: a setting and all it writes, or a value no setting holds. */
export interface PageChange {
  readonly key: string;
  readonly store: BlockId;
  readonly setting?: Setting;
  readonly leaves: readonly ChangedLeaf[];
}
/** What a line says: the values, or a word when they are not to be shown. */
type ChangeText = { readonly note: string } | { readonly before: string; readonly after: string };

const SECRET_KEY = /(^|[_-])(api_?key(_enc)?|encryption_key|token|secret|password|passwd|jeton)$/iu;
/** Named by the list shared with the server, or by its last key (`voice.stt.token`); `max_tokens` is not one. */
const isSecret = (path: string): boolean =>
  (CHEMINS_SECRETS_CONFIG as readonly string[]).includes(path) ||
  SECRET_KEY.test(path.split(".").pop() ?? "");
/** A row being added to a list: one line, whatever it holds. */
const isAdded = (key: string): boolean => key.endsWith(`:${NEW_ROW}`);
/** Beyond, a value says nothing in one line. */
const LONGEST_VALUE = 60;

export function createSaving(
  b: BaseAdmin,
  { readField, savedBlock, savedValue, settingText, settingShown, settingProblem, refusedSettings }: Settings,
) {
  const { vue, ctx, e, nav, links } = b;
  const { computed, ref } = vue;

  const SAVES: Readonly<Record<BlockId, () => Promise<Saved>>> = {
    config: () => links.saveConfigStore(),
    compression: () => links.saveCompressionCfg(),
    engines: () => links.saveEngines(),
    servers: () => links.saveServers(),
    rights: () => links.saveRights(),
    accounts: () => links.saveAccounts(),
    exec: () => links.saveExecConfig(),
    agents: () => links.saveAgentsConfig(),
    routines: () => links.saveRoutinesConfig(),
    audit: () => links.saveAuditSettings(),
    prompts: () => links.savePrompts(),
  };

  const editedBlock = (id: BlockId): unknown =>
    id === "exec" ? links.execConfigPayload() : documentOf(e, id);
  function storeSnapshot(id: BlockId): string | null {
    const edited = editedBlock(id);
    return edited ? JSON.stringify(edited) : null;
  }
  function markAdminStoreClean(id: BlockId): void {
    e.adminPristine.value[id] = storeSnapshot(id);
  }

  /** Pages whose settings are on screen: the one opened, or those the first steps gather on the home page. */
  const shown = computed(() =>
    e.adminTab.value === "overview" && links.setupUnderway() ? SETUP_PAGES : [e.adminTab.value],
  );
  const adminPageChanges = computed<PageChange[]>(() => {
    const lines = new Map<string, PageChange & { leaves: ChangedLeaf[] }>();
    for (const store of new Set(shown.value.flatMap((page) => nav.pages[page]?.stores ?? []))) {
      const edited = editedBlock(store);
      const saved = savedBlock(store);
      if (!edited || !saved) continue;
      for (const leaf of diffLeaves(saved, edited)) {
        const setting = settingAt(store, leaf.path);
        const key = setting && !setting.field.includes("*") ? setting.field : `${store}:${leaf.path}`;
        const line = lines.get(key);
        if (line) line.leaves.push(leaf);
        else lines.set(key, { key, store, setting, leaves: [leaf] });
      }
    }
    return [...lines.values()];
  });
  const adminDrafts = computed(() => shown.value.flatMap(pendingDrafts));
  const adminDirtyCount = computed(() => adminPageChanges.value.length + adminDrafts.value.length);
  const isSavingAdminPage = ref(false);

  function adminChangeLabel({ key, store, leaves }: PageChange): string {
    const path = leaves[0]?.path ?? "";
    if (store === "prompts") return promptName(path);
    const name = settingName(store, path);
    const owner = {
      engines: links.engineName,
      servers: links.serverName,
      rights: links.holderName,
      accounts: links.accountName,
    }[store as string];
    return owner && !isAdded(key) ? `${owner(path.slice(0, path.indexOf(".")))} · ${name}` : name;
  }
  function adminChangeText({ key, setting, leaves }: PageChange): ChangeText {
    if (isAdded(key)) return { note: t("admin:shell.savebar.added") };
    if (setting?.kind === "secret" || leaves.some(({ path }) => isSecret(path)))
      return { note: t("admin:shell.savebar.key_changed") };
    const [leaf, ...others] = leaves;
    const changed = { note: t("admin:shell.savebar.changed") };
    if (!setting || !leaf || (setting.kind === "own" && others.length)) return changed;
    const values =
      setting.kind === "own" || setting.field.includes("*")
        ? [leaf.before, leaf.after]
        : [savedValue(setting.field), readField(setting.field)];
    if (values.some((v) => Array.isArray(v) && v.some((item) => typeof item === "object"))) return changed;
    const [before = "", after = ""] = values.map(
      (v) => settingText(setting, v) || t("admin:shell.savebar.empty"),
    );
    return before.length > LONGEST_VALUE || after.length > LONGEST_VALUE ? changed : { before, after };
  }
  const adminChangeNeedsRestart = ({ store, leaves }: PageChange): boolean =>
    store === "config" && leaves.some(({ path }) => e.restartPaths.value.has(path));

  /** The network profiles are edited in another shape than they are saved, and name the groups: only "Cancel" takes both back. */
  const adminChangeRevertible = ({ key }: PageChange): boolean => !key.startsWith("exec:network_");
  function revertAdminChange({ store, leaves }: PageChange): void {
    const edited = documentOf(e, store);
    for (const { path, before } of leaves) writePath(edited, path, before);
    void ctx.nextTick().then(() => {
      if (!adminDirtyCount.value) e.adminChangesOpen.value = false;
    });
  }

  /** Saves the page, its blocks one after the other then its drafts; true when nothing is left to save. */
  async function saveAdminPage(): Promise<boolean> {
    if (isSavingAdminPage.value) return false;
    if (!adminDirtyCount.value) return true;
    // A page that gathers the changes of others, as the history does, has no settings of its own.
    const changed = adminPageChanges.value.flatMap(({ setting }) => setting ?? []);
    const wrong =
      shown.value.flatMap(refusedSettings)[0] ??
      changed.find((s) => !s.field.includes("*") && settingShown(s) && settingProblem(s));
    if (wrong) {
      ctx.showToast(
        t("admin:shell.savebar.refused", { name: t(wrong.label), reason: settingProblem(wrong) }),
        "error",
      );
      void links.revealField(wrong.field);
      return false;
    }
    const refused = await whileBusy(isSavingAdminPage, async () => {
      // An address just typed is being tried: what is found there is saved with it.
      await Promise.all([links.enginesTried(), links.serversTried()]);
      let count = 0;
      const blocks = new Set(adminPageChanges.value.map((c) => c.store));
      for (const id of blocks) {
        const outcome = await SAVES[id]().catch((err: unknown): Saved => {
          log.warn(`[admin] block ${id} not saved`, err);
          return { refusal: t("admin:common.network_error") };
        });
        if ("held" in outcome) e.adminPristine.value[id] = outcome.held;
        else {
          count += 1;
          if (outcome.refusal) ctx.showToast(outcome.refusal, "error");
        }
      }
      // Read again as the server shows it: a key just written is no longer in the form.
      if (blocks.has("config")) void links.loadAdminConfig();
      for (const draft of adminDrafts.value) if (!(await draft.save())) count += 1;
      return count;
    });
    if (refused) return false;
    ctx.showToast(t("admin:shell.savebar.saved"), "success");
    e.adminChangesOpen.value = false;
    return true;
  }

  /** Goes back to what is saved, without confirmation. */
  function discardAdminPage(): void {
    e.adminChangesOpen.value = false;
    for (const draft of adminDrafts.value) draft.discard();
    const changes = adminPageChanges.value;
    for (const change of changes) if (adminChangeRevertible(change)) revertAdminChange(change);
    if (!changes.every(adminChangeRevertible)) links.restoreExecConfig();
  }

  /** Guard on leaving: true if the page can be left. */
  async function adminConfirmLeave(): Promise<boolean> {
    const count = adminDirtyCount.value;
    if (!count) return true;
    const page = nav.pages[e.adminTab.value];
    const choice = await ctx.openChoice(
      t("admin:shell.savebar.label"),
      t("admin:shell.savebar.pending", { count, page: page ? t(page.labelKey) : "" }),
      [
        { id: "discard", label: t("admin:shell.savebar.discard"), tone: "neutral" },
        { id: "save", label: t("common:actions.save"), tone: "primary" },
      ],
      t("admin:shell.savebar.stay"),
    );
    if (choice === "discard") discardAdminPage();
    return choice === "discard" || (choice === "save" && (await saveAdminPage()));
  }

  const adminViewActive = (): boolean => !b.refs.isAdminView || b.refs.isAdminView.value;

  function guardBeforeUnload(ev: BeforeUnloadEvent): string | undefined {
    if (!adminViewActive() || !adminDirtyCount.value) return undefined;
    ev.preventDefault();
    ev.returnValue = "";
    return "";
  }
  /** Ctrl+S (⌘S) saves the page; what is being typed counts, even in a field that is only read once left. */
  async function shortcutSave(ev: KeyboardEvent): Promise<void> {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.key.toLowerCase() !== "s" || !adminViewActive())
      return;
    ev.preventDefault();
    document.activeElement?.dispatchEvent(new Event("change", { bubbles: true }));
    await ctx.nextTick();
    await saveAdminPage();
  }
  const onKey = (ev: KeyboardEvent): void => void shortcutSave(ev);
  window.addEventListener("beforeunload", guardBeforeUnload);
  document.addEventListener("keydown", onKey);
  const release = (): void => {
    window.removeEventListener("beforeunload", guardBeforeUnload);
    document.removeEventListener("keydown", onKey);
  };

  return {
    adminDirtyCount,
    adminDrafts,
    isSavingAdminPage,
    adminPageChanges,
    adminChangeLabel,
    adminChangeText,
    adminChangeNeedsRestart,
    adminChangeRevertible,
    revertAdminChange,
    adminConfirmLeave,
    saveAdminPage,
    discardAdminPage,
    storeSnapshot,
    markAdminStoreClean,
    release,
  };
}
