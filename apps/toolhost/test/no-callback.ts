// SPDX-License-Identifier: MIT
/** apps/toolhost/test/no-callback.ts — callbacks to the core as without a reachable core: like an empty database, nothing saved or imported. */
import type { FilesCallback } from "../src/files/common";

export const NO_CALLBACK: FilesCallback = {
  accountQuota: () => Promise.resolve(null),
  saveGitCredential: () => Promise.resolve(false),
  gitCredential: () => Promise.resolve(null),
  connectorScopes: () => Promise.resolve([]),
};
