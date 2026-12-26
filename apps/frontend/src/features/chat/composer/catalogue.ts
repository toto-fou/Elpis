// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/catalogue.ts — what the "/" and "+" menus insert: skills and prompts of the account, read once for both, and the skills pinned to the message. */
import { ref } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import { asObjectArray, isObject } from "../../../utils/json-read";
import type { JsonObject } from "../../../utils/json-read";
import { serverList } from "./server-list.ts";

export interface Skill {
  name: string;
  description?: string;
  domain?: string;
  tags?: readonly string[];
}

export interface Prompt {
  id: string;
  title: string;
  content: string;
  /** Received from another account. */
  shared: boolean;
}

interface CatalogueContext {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  loadTemplates(reload?: boolean): Promise<unknown>;
}

export function createCatalogue({ http, showToast, loadTemplates }: CatalogueContext) {
  const pinnedSkills: Ref<Skill[]> = ref([]);

  /** Objects of the `key` list of a route; `null` if it cannot be read. */
  async function readList(url: string, key: string): Promise<JsonObject[] | null> {
    const res = await http.request(url, {}, { schema: z.unknown() });
    return res.type === "ok" && isObject(res.value) ? asObjectArray(res.value[key]) : null;
  }

  const skills = serverList<Skill>(
    "skills:changed",
    async () => {
      const list = (await readList("/api/skills", "skills")) as Skill[] | null;
      // A personal skill may carry the name of a global one: a name is listed once.
      return list?.filter((s, i) => s.name && list.findIndex((x) => x.name === s.name) === i) ?? null;
    },
    () => showToast(t("chat:composer.slash.load_failed_skills"), "error"),
    http.session,
  );

  // The account's prompts, then those received: kept when only one of the two reads fails.
  const prompts = serverList<Prompt>(
    "prompts:changed",
    async () => {
      const lists = await Promise.all(
        ["/api/prompts", "/api/prompts/shared"].map((url) => readList(url, "items")),
      );
      if (lists.every((l) => l === null)) return null;
      return lists.flatMap((list, shared) =>
        (list ?? [])
          .filter((p) => p["content"])
          .map((p) => ({
            id: (shared ? "s" : "") + String(p["id"]),
            title: String(p["title"] || ""),
            content: String(p["content"]),
            shared: !!shared,
          })),
      );
    },
    () => showToast(t("chat:composer.slash.load_failed_prompts"), "error"),
    http.session,
  );

  /** Reads skills, prompts and templates if older than 30 s, or always with `reload`. */
  function preloadCatalogue(reload?: boolean): void {
    void skills.load(reload);
    void prompts.load(reload);
    void loadTemplates(reload);
  }

  function removePinnedSkill(name: string): void {
    pinnedSkills.value = pinnedSkills.value.filter((s) => s.name !== name);
  }

  function toggleSkill(skill: Skill): void {
    if (pinnedSkills.value.some((s) => s.name === skill.name)) removePinnedSkill(skill.name);
    else pinnedSkills.value = [...pinnedSkills.value, skill];
  }

  return {
    catalogueSkills: skills.items,
    cataloguePrompts: prompts.items,
    pinnedSkills,
    preloadCatalogue,
    removePinnedSkill,
    toggleSkill,
  };
}
