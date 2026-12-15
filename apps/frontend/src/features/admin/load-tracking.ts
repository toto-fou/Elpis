// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/load-tracking.ts — state of the console loaders: failure (and what to retry) or date of the last success, to say "cannot load" instead of "empty". */
import { reactive } from "vue";
import { t } from "../../platform/i18n";

interface LoadFailure {
  readonly name: string;
  readonly message: string;
  readonly retry: () => unknown;
}

const failures = reactive<Record<string, LoadFailure | undefined>>({});
const success = reactive<Record<string, number | undefined>>({});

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
  }
  return false;
}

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
}
