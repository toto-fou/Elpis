// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/load-tracking.ts — state of the console loaders: failure (and what to retry) or date of the last success, to say "cannot load" instead of "empty". */
import { reactive } from "vue";
import type { ZodType } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";

interface LoadFailure {
  readonly name: string;
  readonly message: string;
  readonly retry: () => unknown;
}

const failures = reactive<Record<string, LoadFailure | undefined>>({});
const success = reactive<Record<string, number | undefined>>({});
/** Loaders whose first answer is on its way. */
const awaited = reactive(new Set<string>());

export function loadSucceeded(name: string): void {
  delete failures[name];
  success[name] = Date.now();
}

export function loadFailed(name: string, message: string, retry: () => unknown): void {
  failures[name] = { name, message, retry };
}

/** Runs a loader: true = success, false or exception = failure (the message says why, else "ask your administrator"). */
export async function trackLoading(
  name: string,
  load: () => Promise<boolean>,
  retry: () => unknown,
): Promise<boolean> {
  if (success[name] === undefined) awaited.add(name);
  try {
    if (await load()) {
      loadSucceeded(name);
      return true;
    }
    loadFailed(name, t("admin:common.server_no_answer"), retry);
  } catch (err) {
    loadFailed(
      name,
      err instanceof Error && err.message ? err.message : t("admin:common.network_error"),
      retry,
    );
  } finally {
    awaited.delete(name);
  }
  return false;
}

/** The loader of one address: `take` keeps its answer; the page says a failure, with a retry. */
export function pageReader<T>(
  http: Pick<HttpClient, "get">,
  name: string,
  url: string,
  schema: ZodType<T>,
  take: (reply: T) => void,
): () => Promise<void> {
  const load = async (): Promise<void> => {
    await trackLoading(
      name,
      async () => {
        const r = await http.get(url, schema);
        if (r.type === "ok") take(r.value);
        return r.type === "ok";
      },
      load,
    );
  };
  return load;
}

/** The first answer of one of these loaders is still on its way: until then a page would say "none" of what it has not read. */
export const stillAwaited = (loaders: readonly string[]): boolean =>
  loaders.some((name) => awaited.has(name));

interface PageLoading {
  readonly failures: readonly LoadFailure[];
  /** Date (ms) of the data shown: the oldest success among the failing loaders, or `null` if there never was one. */
  readonly fraicheur: number | null;
}

/** Failures of a page's loaders and freshness of the data it still shows. */
export function loadingOf(loaders: readonly string[]): PageLoading {
  const failing = loaders.flatMap((name) => {
    const e = failures[name];
    return e ? [e] : [];
  });
  const dates = failing.flatMap((e) => {
    const d = success[e.name];
    return d === undefined ? [] : [d];
  });
  return { failures: failing, fraicheur: dates.length === failing.length ? Math.min(...dates) : null };
}

export function resetLoadTracking(): void {
  for (const k of Object.keys(failures)) delete failures[k];
  for (const k of Object.keys(success)) delete success[k];
  awaited.clear();
}
