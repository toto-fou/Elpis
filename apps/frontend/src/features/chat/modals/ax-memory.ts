// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/modals/ax-memory.ts — AX memory as the chat's window and the console read it: the sites visited by the assistant's browser, the ASCII tree of each. */
import { ref } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { asObjectArray, asString } from "../../../utils/json-read";

const objectSchema = z.record(z.string(), z.unknown());

interface SiteAx {
  site: string;
  elements?: number;
  paths?: number;
  transitions?: number;
  has_credentials?: boolean;
  cred_username?: string;
}

export interface AxMemoryDeps {
  readonly http: HttpClient;
  readonly ctx: { showToast(message: string, type?: string): unknown };
}

export function createAxMemory({ http, ctx }: AxMemoryDeps) {
  const axSites: Ref<SiteAx[]> = ref([]);
  const axExpanded: Ref<Record<string, boolean>> = ref({});
  const axTrees: Ref<Record<string, string>> = ref({});
  const axTreeLoading: Ref<Record<string, boolean>> = ref({});
  const axLoading = ref(false);

  /** False when the list could not be read (said to the user). */
  async function loadAxSites(): Promise<boolean> {
    axLoading.value = true;
    try {
      const r = await http.request("/api/ax/sites", {}, { schema: objectSchema });
      if (r.type !== "ok") {
        const text = t("chat:modals.ax.unavailable");
        const message = failureMessage(r, text, { network: text });
        if (message !== null) ctx.showToast(message, "error");
        return false;
      }
      axSites.value = asObjectArray(r.value["sites"]) as unknown as SiteAx[];
      return true;
    } finally {
      axLoading.value = false;
    }
  }

  async function toggleAxSite(site: string): Promise<void> {
    if (axExpanded.value[site]) {
      axExpanded.value = { ...axExpanded.value, [site]: false };
      return;
    }
    axExpanded.value = { ...axExpanded.value, [site]: true };
    if (!axTrees.value[site]) {
      axTreeLoading.value = { ...axTreeLoading.value, [site]: true };
      try {
        const r = await http.request(
          "/api/ax/sites/" + encodeURIComponent(site) + "/tree-ascii",
          {},
          { schema: objectSchema },
        );
        const message = failureMessage(r, t("chat:modals.ax.tree_unavailable", { site }));
        if (r.type === "ok")
          axTrees.value = {
            ...axTrees.value,
            [site]: asString(r.value["ascii"]) || t("chat:modals.ax.empty_tree"),
          };
        else if (message !== null) ctx.showToast(message, "error");
      } finally {
        axTreeLoading.value = { ...axTreeLoading.value, [site]: false };
      }
    }
  }

  return { axSites, axExpanded, axTrees, axTreeLoading, axLoading, loadAxSites, toggleAxSite };
}

/** The chat's window, opened from the MCP panel. */
export function createAxWindow(deps: AxMemoryDeps) {
  const memory = createAxMemory(deps);
  const showAxModal = ref(false);
  async function openAxModal(): Promise<void> {
    showAxModal.value = true;
    await memory.loadAxSites();
  }
  return { ...memory, showAxModal, openAxModal };
}
export type AxWindow = ReturnType<typeof createAxWindow>;
