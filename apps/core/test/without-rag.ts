// SPDX-License-Identifier: MIT
/** apps/core/test/without-rag.ts — recorded dashboards and reports read without the RAG widgets, which went with the RAG. */
import { estDict } from "@elpis/common";

/** Widgets of the RAG: the query count and the hourly chart. */
const RAG_WIDGETS: ReadonlySet<string> = new Set(["kpi_rag_hits", "rag_usage"]);

/** A recorded dashboard, widget set or report without the RAG widgets: layout entries, ids in lists, keys of data and labels. */
export function withoutRagWidgets(value: unknown): unknown {
  if (Array.isArray(value))
    return value
      .filter((x) => !RAG_WIDGETS.has(typeof x === "string" ? x : estDict(x) ? String(x["id"]) : ""))
      .map(withoutRagWidgets);
  if (!estDict(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !RAG_WIDGETS.has(k))
      .map(([k, v]) => [k, withoutRagWidgets(v)]),
  );
}
