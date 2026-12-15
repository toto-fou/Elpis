// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/dompurify-monaco.ts — DOMPurify for Monaco, instead of its bundled copy (vite.config.mts): a separate instance, because Monaco empties its hooks (`removeAllHooks`). */
import DOMPurify from "dompurify";

export default DOMPurify(window);
