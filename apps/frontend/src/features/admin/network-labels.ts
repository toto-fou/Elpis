// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/network-labels.ts — the texts of the network view: the catalogue messages of network-view.ts turned into text in the interface language. */
import { formatList } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { Message, Shown, ViewRow } from "./network-view";

/** A row of the view with its texts: name, detail and ports (`""` when no port passes). */
export type LabelledRow = Omit<ViewRow, "name" | "detail" | "ports"> & {
  name: string;
  detail: string;
  ports: string;
};

/** Text of a message: data as is, catalogue text with its parameters, list joined by the language's list format or by its separator. */
export function showText(shown: Shown): string {
  if (typeof shown === "string") return shown;
  if ("key" in shown)
    return shown.params === undefined ? t(shown.key) : t(shown.key, textParams(shown.params));
  const items = shown.list.map(showText);
  return shown.separator === undefined ? formatList(items) : items.join(showText(shown.separator));
}

function textParams(params: NonNullable<Message["params"]>): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      typeof value === "number" ? value : showText(value),
    ]),
  );
}

/** A row with its texts, for the graph and the table. */
export function labelRow(row: ViewRow): LabelledRow {
  return { ...row, name: showText(row.name), detail: showText(row.detail), ports: showText(row.ports) };
}

/** Text shown and copied: the iptables-restore input, then the ip6tables calls. */
export function rulesText(r: { ipv4: readonly string[]; ipv6: readonly string[] }): string {
  return [...r.ipv4, "", t("admin:network.rules.ipv6_comment"), ...r.ipv6.map((l) => `ip6tables ${l}`)].join(
    "\n",
  );
}
