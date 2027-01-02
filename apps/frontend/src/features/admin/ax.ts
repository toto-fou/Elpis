// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/ax.ts — console › Assistant › Driven machines: what the assistant's browser learnt of each site, to forget or to learn again. */
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { createAxMemory } from "../chat/modals/ax-memory";
import { send } from "./failure";
import { trackLoading } from "./load-tracking";
import type { BaseAdmin } from "./state";

export function createAx(b: BaseAdmin) {
  const { vue, ctx } = b;
  const memory = createAxMemory(b);
  const { axSites, axExpanded, axTrees } = memory;
  /** Sites the actions apply to. */
  const axSelected: Ref<string[]> = vue.ref([]);

  async function loadAxSites(): Promise<void> {
    const read = async (): Promise<boolean> => (await memory.readAxSites()).type === "ok";
    if (await trackLoading("loadAxSites", read, loadAxSites)) axSelected.value = [];
  }
  function selectAllAx(all: boolean): void {
    axSelected.value = all ? axSites.value.map(({ site }) => site) : [];
  }

  /** Changes what is kept, says so, then reads the list again: no tree already shown is still true. */
  async function change(method: string, url: string, done: TextKey, json?: unknown): Promise<void> {
    const options = { json, unconfirmed: "admin:screens.unconfirmed" } as const;
    if (!(await send(b, method, url, "admin:screens.failed", options))) return;
    ctx.showToast(t(done), "success");
    axTrees.value = {};
    axExpanded.value = {};
    await loadAxSites();
  }
  const learnAxAgain = (): Promise<void> =>
    change("POST", "/api/ax/bulk-mark-stale", "admin:screens.to_learn", { sites: axSelected.value });
  async function forgetAx(): Promise<void> {
    const sites = axSelected.value;
    const ok = await ctx.openConfirm(
      t("admin:screens.forget_title", { count: sites.length }),
      t("admin:screens.forget_body"),
      true,
      t("admin:screens.forget"),
    );
    if (ok) await change("POST", "/api/ax/bulk-delete", "admin:screens.forgotten", { sites });
  }
  async function forgetAllAx(): Promise<void> {
    const ok = await ctx.openTypedConfirm(
      t("admin:screens.all_title"),
      t("admin:screens.all_body"),
      t("admin:screens.all_word"),
      t("admin:screens.forget_all"),
    );
    if (ok) await change("DELETE", "/api/ax/all?confirm=WIPE", "admin:screens.forgotten");
  }

  return { ...memory, axSelected, loadAxSites, selectAllAx, learnAxAgain, forgetAx, forgetAllAx };
}
