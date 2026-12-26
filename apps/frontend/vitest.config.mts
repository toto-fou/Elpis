// SPDX-License-Identifier: MIT
/** apps/frontend/vitest.config.mts — Vitest project "web": modules and components of the interface under happy-dom. */
import { defineProject, mergeConfig } from "vitest/config";

import vite from "./vite.config.mts";

export default mergeConfig(
  vite,
  defineProject({
    test: {
      name: "web",
      root: import.meta.dirname,
      include: ["test/**/*.test.ts"],
      environment: "happy-dom",
      setupFiles: ["test/preparation-dom.ts"],
      // No server under the tests: an iframe (preview of the chat, of the editor) does not load its page.
      environmentOptions: { happyDOM: { settings: { disableIframePageLoading: true } } },
    },
  }),
);
