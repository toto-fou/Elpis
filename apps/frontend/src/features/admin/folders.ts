// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/folders.ts — console: where the application keeps what it holds, the space each thing takes and the pages that recall it. */
import { foldersSchema, placesSchema } from "@elpis/contracts";
import type { FolderId, FolderSize, Places } from "@elpis/contracts";
import { computed, proxyRefs, shallowRef } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { createFeed } from "./activity";
import { formatBytes } from "./formats";
import { pageReader } from "./load-tracking";
import type { PageId } from "./registry";
import type { BaseAdmin } from "./state";

interface Known {
  readonly label: TextKey;
  readonly group: TextKey;
  /** Pages it is about: each recalls it at its foot, and its name leads to the first. */
  readonly pages: readonly PageId[];
  readonly hint?: TextKey;
}
const DATA = "admin:nav.families.data";
const CONFIGURATION = "admin:folders.groups.configuration";
const LOGS = "admin:folders.groups.logs";
const APPLICATION = "admin:folders.groups.application";
export const FOLDERS: Readonly<Record<FolderId, Known>> = {
  database: { label: "admin:folders.database", group: DATA, pages: ["database", "retention"] },
  sandboxes: {
    label: "admin:folders.sandboxes",
    group: DATA,
    pages: ["sandbox-containers", "sandbox-limits"],
  },
  memory: { label: "admin:folders.memory", group: DATA, pages: [] },
  skills: { label: "admin:folders.skills", group: DATA, pages: [] },
  user_skills: { label: "admin:folders.user_skills", group: DATA, pages: [] },
  history: { label: "admin:folders.history", group: DATA, pages: ["retention"] },
  skins: { label: "admin:folders.skins", group: DATA, pages: ["skins"] },
  prompts: { label: "admin:folders.prompts", group: DATA, pages: ["prompts"] },
  backups: { label: "admin:folders.backups", group: DATA, pages: ["backup"] },
  config: {
    label: "admin:folders.config",
    group: CONFIGURATION,
    pages: ["changed-settings", "history"],
  },
  mcp: { label: "admin:folders.mcp", group: CONFIGURATION, pages: ["mcp"] },
  env: { label: "admin:folders.env", group: CONFIGURATION, pages: [] },
  vault_key: {
    label: "admin:folders.vault_key",
    group: CONFIGURATION,
    pages: ["secrets"],
    hint: "admin:folders.vault_key_help",
  },
  logs: { label: "admin:folders.logs", group: LOGS, pages: ["technical-log"] },
  audit: { label: "admin:folders.audit", group: LOGS, pages: ["security-log", "audit-logging"] },
  program: { label: "admin:folders.program", group: APPLICATION, pages: ["version"] },
};
/** Pages that recall a place. */
export const RECALLED: ReadonlySet<string> = new Set(Object.values(FOLDERS).flatMap(({ pages }) => pages));
/** Mark of the row of a place, which the search leads to. */
export const placeField = (id: string): string => `place:${id}`;

const AGAIN_MS = 3000;
export const sizeText = (bytes: number | null | undefined): string => {
  if (bytes === null || bytes === undefined) return "…";
  return bytes ? formatBytes(bytes) : t("admin:folders.empty");
};

export function createFolders({ http, e, nav }: BaseAdmin) {
  const onScreen = (): boolean =>
    nav.pages[e.adminTab.value]?.loaders.some(([name]) => name === "loadFolders") ?? false;
  let again: ReturnType<typeof setTimeout> | undefined;
  const sizes = createFeed("loadFolders", async (): Promise<readonly FolderSize[] | null> => {
    clearTimeout(again);
    const r = await http.get("/api/admin/folders", foldersSchema);
    if (r.type !== "ok") return null;
    // Measured one after the other by the server: asked again until every size is there.
    if (onScreen() && r.value.folders.some(({ bytes }) => bytes === null))
      again = setTimeout(() => void sizes.load(), AGAIN_MS);
    return r.value.folders;
  });
  const read = shallowRef<Places | null>(null);
  const loadPlaces = pageReader(http, "loadPlaces", "/api/admin/places", placesSchema, (reply) => {
    read.value = reply;
  });

  const rows = computed(() =>
    (read.value?.places ?? []).map(({ id, path, variable }) => {
      const { label, group, pages, hint } = FOLDERS[id];
      const size = sizes.data.value?.find((of) => of.id === id);
      return {
        id,
        path,
        variable,
        pages,
        name: t(label),
        group: t(group),
        help: hint && t(hint),
        /** A database can be on another server. */
        here: path.startsWith("/"),
        bytes: size?.bytes ?? null,
        size: sizeText(size?.bytes),
        partial: size?.partial ? t("admin:folders.partial") : undefined,
      };
    }),
  );
  /** What the application takes on this server; `null` until everything is measured. */
  const used = computed(() => {
    const measured = rows.value.filter(({ here }) => here).map(({ bytes }) => bytes);
    return measured.reduce((sum, bytes) => (sum === null || bytes === null ? null : sum + bytes), 0);
  });

  return {
    folderSizes: sizes.data,
    places: proxyRefs({
      rows,
      used,
      free: computed(() => read.value?.free_bytes ?? 0),
      server: computed(() => read.value?.server ?? ""),
      /** Every place, one line each, to paste elsewhere. */
      list: computed(() => rows.value.map((row) => t("admin:folders.line", row)).join("\n")),
    }),
    loadFolders: sizes.load,
    loadPlaces,
    releaseFolders: (): void => clearTimeout(again),
  };
}
