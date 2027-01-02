// SPDX-License-Identifier: MIT
/** apps/core/src/admin/list-query.ts — SQL of the console lists: escaped LIKE search, order by an allowed column. */
import { HttpError } from "@elpis/common";

const SEARCH_MAX = 100;

/** LIKE pattern of a typed search (its wildcards made plain, its length bounded), `null` when it is empty. */
export function searchPattern(typed: string): string | null {
  const text = typed.trim().slice(0, SEARCH_MAX);
  return text === "" ? null : `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
}

/** Condition "one of the columns contains the search", whatever the case, and its bound values; `null` without a search. */
export function searchCondition(
  typed: string,
  columns: readonly string[],
): { sql: string; params: string[] } | null {
  const pattern = searchPattern(typed);
  if (pattern === null) return null;
  return {
    sql: `(${columns.map((c) => `LOWER(${c}) LIKE LOWER(?) ESCAPE '\\'`).join(" OR ")})`,
    params: columns.map(() => pattern),
  };
}

/** ORDER BY one of the allowed columns, the first by default (400 for any other), then by `id`; its SQL comes from the list, never from the request. */
export function orderBy(column: string, way: string, allowed: Readonly<Record<string, string>>): string {
  if (!["", "asc", "desc"].includes(way)) throw new HttpError(400, "Unknown sort direction");
  if (column !== "" && !Object.hasOwn(allowed, column)) throw new HttpError(400, "Unknown sort column");
  const sql = allowed[column] ?? Object.values(allowed)[0];
  const to = way === "asc" ? "ASC" : "DESC";
  // Lines without a value come last, whatever the database.
  return `ORDER BY CASE WHEN ${sql} IS NULL THEN 1 ELSE 0 END, ${sql} ${to}, id ${to}`;
}
