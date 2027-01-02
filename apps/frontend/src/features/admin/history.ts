// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/history.ts — console: the settings changed from it, read back from the security log: what each was and became, who changed it, and the way back to its former value. */
import { EVERYONE, settingsHistorySchema } from "@elpis/contracts";
import type { SettingChange, SettingsHistory } from "@elpis/contracts";
import { computed, proxyRefs, ref, shallowRef } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { isObject } from "../../utils/json-read";
import { reportReadFailure, whileBusy } from "./failure";
import { momentText } from "./figures";
import { loadingOf, pageReader } from "./load-tracking";
import { promptName } from "./prompts";
import { fileKey, PAGE_OF, plainText, settingOfKey } from "./settings";
import type { Field, Setting } from "./settings";
import { defaultOf } from "./settings/defaults";
import { same } from "./settings/values";
import type { Settings } from "./settings/values";
import { KEPT_KEY } from "./state";
import type { BaseAdmin } from "./state";

const URL = "/api/admin/settings-history";
/** What pages set without a setting of the table, by the start of its key. */
const DRAWN: readonly (readonly [key: string, label: TextKey])[] = [
  ["auth.base_url", "admin:sso.page.base_url"],
  ["auth.allow_local_password", "admin:sso.page.local_password"],
  ["backup.remote.enabled", "admin:data.remote.title"],
  ["backup.remote.scope", "admin:backup.content"],
  ["backup.remote.schedule", "admin:backup.rhythm"],
  ["backup.remote", "admin:data.remote.destination"],
  ["security.https.enabled", "admin:nav.pages.https.label"],
  ["security.listen", "admin:security.https.listen"],
  ["auth", "admin:nav.pages.oidc.label"],
];
const PROMPT = "prompts.";
const PROSE: ReadonlySet<string | undefined> = new Set(["text", "area"]);

/** One value that was changed, as the console writes it. */
interface ChangeRow {
  readonly path: string;
  readonly name: string;
  /** What is left of the key under the setting that holds it. */
  readonly part: string;
  /** Page that sets it, named when the setting does not bear its name. */
  readonly page: string;
  readonly place: string;
  readonly field: string;
  /** Empty when the log cannot tell it from the one after. */
  readonly before: string;
  readonly after: string;
  /** Writes the former value in the form; absent once another one is kept or when it was not logged whole. */
  readonly back?: () => void;
}

/** A long value, of which the log keeps the length and a fingerprint. */
const isDigest = (value: unknown): boolean => isObject(value) && "sha256" in value;

export function createHistory(b: BaseAdmin, settings: Settings) {
  const { http, ctx, nav, links, e } = b;
  const { readField, savedValue, settingText, writeSetting } = settings;

  const read = shallowRef<SettingsHistory | null>(null);
  const loadHistory = pageReader(http, "loadHistory", URL, settingsHistorySchema, (reply) => {
    read.value = reply;
  });
  const reading = ref(false);
  /** Reads further back, until something else was changed or the log is over. */
  const loadOlder = (): Promise<void> =>
    whileBusy(reading, async () => {
      for (let shown = read.value; shown?.cursor;) {
        const r = await http.get(`${URL}?cursor=${encodeURIComponent(shown.cursor)}`, settingsHistorySchema);
        if (r.type !== "ok") {
          reportReadFailure(ctx, r, t("admin:common.server_no_answer"));
          return;
        }
        if (read.value !== shown) return;
        const { saves, names, cursor } = r.value;
        read.value = shown = {
          saves: [...shown.saves, ...saves],
          names: { ...shown.names, ...names },
          cursor,
        };
        if (saves.length) return;
      }
    });

  function textOf(value: unknown, setting?: Setting, prose = PROSE.has(setting?.kind)): string {
    if (value === KEPT_KEY) return t("admin:secret.saved");
    if (isDigest(value) && prose)
      return t("admin:prompts.length", { count: Number((value as { len: number }).len) });
    const text = setting ? settingText(setting, value) : plainText(value);
    return text || t(isObject(value) ? "admin:changed.custom" : "admin:shell.savebar.empty");
  }
  /** Both values, or a word when they read the same. */
  const textsOf = (before: string, after: string): Pick<ChangeRow, "before" | "after"> =>
    before === after ? { before: "", after: t("admin:shell.savebar.changed") } : { before, after };

  function promptRow({ path, before, after }: SettingChange): ChangeRow {
    const page = "prompts";
    const category = path.slice(PROMPT.length);
    const text = (value: unknown): string =>
      value === null ? t("admin:prompts.restore") : textOf(value, undefined, true);
    return {
      path,
      name: promptName(category),
      part: "",
      page,
      place: nav.pages[page]?.label ?? "",
      field: `prompts:${category}`,
      ...textsOf(text(before), text(after)),
    };
  }

  /** What a change is of, when several have the same setting: its place in the block and its name, empty once it is gone. */
  function ownerOf(path: string): { readonly row: string; readonly name: string } | undefined {
    const [, list = "", row = ""] = /^(engines|mcp_servers|rights)\.([^.]+)\./u.exec(path) ?? [];
    if (list === "engines") return { row, name: e.engineForms.value[row] ? links.engineName(row) : "" };
    if (list === "mcp_servers") return { row, name: e.serverForms.value[row] ? links.serverName(row) : "" };
    if (list !== "rights") return undefined;
    return { row, name: row === EVERYONE ? links.holderName(row) : (read.value?.names[row] ?? "") };
  }

  /** The row of a change, with the way back from the last one of a setting; none for what is written along with it: a value that already applied, one the console has no setting for. */
  function rowsOf(change: SettingChange, last: boolean): ChangeRow[] {
    const { path } = change;
    if (path.startsWith(PROMPT)) return [promptRow(change)];
    const { setting, part = "" } = settingOfKey(path) ?? {};
    const [start, label = setting?.label] = DRAWN.find(([key]) => path.startsWith(key)) ?? [];
    if (!label && change.before === null) return [];
    const whole = part ? undefined : setting;
    if (whole?.along && fileKey(whole.field) !== path) return [];
    const owner = ownerOf(path);
    const field = setting?.field.replaceAll("*", () => owner?.row ?? "") as Field | undefined;
    const usual = field && defaultOf(part ? (`${field}.${part}` as Field) : field);
    const before = change.before ?? usual;
    const after = change.after ?? usual;
    if (same(before, after) && before !== KEPT_KEY && !isDigest(before)) return [];

    const ofAccount = !!owner?.row.startsWith("user:");
    const page = ofAccount ? "accounts" : ((setting && PAGE_OF.get(setting)) ?? nav.pageForPath(path));
    const place = nav.pages[page]?.label ?? "";
    const whose = owner?.name || (path.startsWith("rights.") ? t("admin:history.deleted") : "");
    const name = label ? [whose, t(label)].filter(Boolean).join(" · ") : place || path;
    const restorable =
      last &&
      whole &&
      field &&
      whole.kind !== "own" &&
      (owner ? !!owner.name : before !== undefined) &&
      ![before, after].some((value) => value === KEPT_KEY || isDigest(value)) &&
      same(savedValue(field), after) &&
      !same(readField(field), before);
    return [
      {
        path,
        name,
        part: start ? path.slice(start.length + 1) : setting ? part : place ? path : "",
        page: page || "history",
        place: place === name ? "" : place,
        field: field ?? "",
        ...textsOf(textOf(before, whole), textOf(after, whole)),
        ...(restorable ? { back: () => writeSetting({ ...whole, field }, before) } : {}),
      },
    ];
  }

  const saves = computed(() => {
    const met = new Set<string>();
    return (read.value?.saves ?? []).flatMap(({ at, by, changes, more }) => {
      const rows = changes.flatMap((change) => rowsOf(change, !met.has(change.path)));
      for (const { path } of changes) met.add(path);
      const moment = momentText(at, undefined, Date.now() / 1000);
      return rows.length || more ? [{ at, by: by ?? "", moment, rows, more }] : [];
    });
  });
  /** What stands for the list when nothing can be shown. */
  const said = computed(() => {
    const [failure] = loadingOf(["loadHistory"]).failures;
    if (failure || !read.value || saves.value.length) return failure?.message ?? "";
    return t(read.value.cursor ? "admin:history.none_lately" : "admin:history.none");
  });
  return {
    history: proxyRefs({
      saves,
      said,
      /** The last values changed, one by one. */
      latest: computed(() =>
        saves.value.flatMap(({ rows, by, moment }) => rows.map((row) => ({ ...row, by, moment }))),
      ),
      further: computed(() => !!read.value?.cursor),
      reading,
    }),
    loadHistory,
    loadOlder,
  };
}
