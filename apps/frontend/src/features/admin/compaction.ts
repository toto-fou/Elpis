// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/compaction.ts — console › Models › Compaction: its settings, read and saved as one block. */
import { schemaCompressionConfig } from "@elpis/contracts";
import type { CompressionConfig } from "@elpis/contracts";
import type { Ref } from "vue";

import { saveBlock } from "./failure";
import { pageReader } from "./load-tracking";
import { takeBlock } from "./state";
import type { BaseAdmin, Saved } from "./state";

const URL = "/api/admin/compression-config";

export function createCompaction(b: BaseAdmin) {
  const { e, http } = b;
  const { compressionCfg } = e;

  const loadCompressionCfg = pageReader(http, "loadCompressionCfg", URL, schemaCompressionConfig, (reply) => {
    takeBlock(e, "compression", compressionCfg as Ref<CompressionConfig>, reply);
  });
  const saveCompressionCfg = (): Promise<Saved> =>
    saveBlock(
      b,
      "compression",
      { url: URL, json: compressionCfg.value, schema: schemaCompressionConfig },
      (reply, untouched) => {
        if (untouched) compressionCfg.value = reply;
      },
    );

  return { compressionCfg, loadCompressionCfg, saveCompressionCfg };
}
