// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/prompts.ts — console › Assistant › Prompts: the texts sent to the model, each read when it is opened, then edited as one more block of the save bar; taken into account without a restart. */
import { schemaReponsePromptSysteme, schemaReponsePromptsSysteme } from "@elpis/contracts";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { reportReadFailure, saveRefusal, send } from "./failure";
import { pageReader } from "./load-tracking";
import { diffLeaves } from "./state";
import type { BaseAdmin, Saved } from "./state";

/** The ones an administrator may want to change, most useful first; the others go by the name of their file. */
const USUAL: ReadonlyMap<string, { readonly name: TextKey; readonly role: TextKey }> = new Map([
  ["CHATBOT_SYSTEM", { name: "admin:prompts.chat.name", role: "admin:prompts.chat.role" }],
  ["COMPRESSOR_SYSTEM", { name: "admin:prompts.compaction.name", role: "admin:prompts.compaction.role" }],
  ["AX_MEMORY_HEADER", { name: "admin:prompts.screens.name", role: "admin:prompts.screens.role" }],
  ["VISION_READ", { name: "admin:prompts.reading.name", role: "admin:prompts.reading.role" }],
  ["VISION_DETECT", { name: "admin:prompts.detection.name", role: "admin:prompts.detection.role" }],
]);
export const promptName = (category: string): string => {
  const usual = USUAL.get(category);
  return usual ? t(usual.name) : category;
};

interface PromptRow {
  readonly category: string;
  readonly name: string;
  readonly role: string;
  readonly modified: boolean;
}

const urlOf = (category: string): string => `/api/admin/system-prompts/${encodeURIComponent(category)}`;

export function createPrompts(b: BaseAdmin) {
  const { vue, ctx, e, http } = b;
  const { computed, ref } = vue;
  const listed: Ref<readonly { category: string; modified: boolean }[]> = ref([]);
  const texts = e.promptTexts;

  const rows = computed<PromptRow[]>(() =>
    listed.value.map(({ category, modified }) => {
      const usual = USUAL.get(category);
      return { category, name: promptName(category), role: usual ? t(usual.role) : "", modified };
    }),
  );
  const usualPrompts = computed(() =>
    [...USUAL.keys()].flatMap((category) => rows.value.filter((row) => row.category === category)),
  );
  const otherPrompts = computed(() => rows.value.filter((row) => !USUAL.has(row.category)));

  const loadSystemPrompts = pageReader(
    http,
    "loadSystemPrompts",
    "/api/admin/system-prompts",
    schemaReponsePromptsSysteme,
    ({ items }) => {
      listed.value = items.map((it) => ({ category: it.category, modified: it.modified === true }));
    },
  );

  /** Keeps a text as the server holds it, the others being edited or not. */
  function keepText(category: string, text: string): void {
    const saved = JSON.parse(e.adminPristine.value.prompts ?? "{}") as Record<string, string>;
    e.adminPristine.value.prompts = JSON.stringify({ ...saved, [category]: text });
  }
  const untouched = (category: string): boolean => {
    const saved = JSON.parse(e.adminPristine.value.prompts ?? "{}") as Record<string, string>;
    return texts.value[category] === saved[category];
  };
  async function readPrompt(category: string): Promise<void> {
    const r = await http.get(urlOf(category), schemaReponsePromptSysteme);
    if (r.type !== "ok") {
      reportReadFailure(ctx, r, t("admin:prompts.read_failed", { name: promptName(category) }));
      return;
    }
    // Typed meanwhile: the text on screen stays.
    if (!untouched(category)) return;
    keepText(category, r.value.content);
    texts.value[category] = r.value.content;
  }
  const showPrompt = async (category: string): Promise<void> => {
    if (untouched(category)) await readPrompt(category);
  };

  /** Each changed text is a file of its own: one refused leaves the others saved. */
  async function savePrompts(): Promise<Saved> {
    const saved: unknown = JSON.parse(e.adminPristine.value.prompts ?? "{}");
    let refusal: string | null | undefined;
    for (const { path: category, after } of diffLeaves(saved, texts.value)) {
      const r = await http.request(urlOf(category), { method: "PUT" }, { json: { content: after } });
      if (r.type === "ok") keepText(category, String(after));
      else refusal = saveRefusal(r);
    }
    void loadSystemPrompts();
    return refusal === undefined ? { held: e.adminPristine.value.prompts } : { refusal };
  }

  /** Drops the version written in the console: the text of the application applies again. */
  async function restorePrompt(category: string): Promise<void> {
    const ok = await ctx.openConfirm(
      t("admin:prompts.restore"),
      t("admin:prompts.restore_body", { name: promptName(category) }),
      true,
      t("admin:prompts.restore"),
    );
    if (!ok || !(await send(b, "DELETE", urlOf(category), "admin:prompts.restore_failed", { detail: true })))
      return;
    await Promise.all([readPrompt(category), loadSystemPrompts()]);
  }

  return {
    promptTexts: texts,
    usualPrompts,
    otherPrompts,
    loadSystemPrompts,
    showPrompt,
    savePrompts,
    restorePrompt,
  };
}
