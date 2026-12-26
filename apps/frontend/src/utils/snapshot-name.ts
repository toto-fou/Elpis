// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/snapshot-name.ts — displayed name of a sandbox snapshot. */
import type { Instantane } from "@elpis/contracts";

import { formatDateTime } from "../platform/format";
import { t } from "../platform/i18n";

/** The name typed by the user, else what took the snapshot and when. */
export function snapshotName(snap: Pick<Instantane, "name" | "origin" | "ts">): string {
  if (snap.name) return snap.name;
  const date = formatDateTime(snap.ts * 1000, { dateStyle: "short", timeStyle: "short" });
  return snap.origin === "import"
    ? t("settings:sandbox.snapshot_before_import", { date })
    : t("settings:sandbox.snapshot_of", { date });
}
