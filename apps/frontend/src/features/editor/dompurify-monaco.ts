// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/dompurify-monaco.ts — DOMPurify de Monaco à la place de sa copie embarquée (vite.config.mts) : instance à part, car Monaco vide ses crochets (`removeAllHooks`). */
import DOMPurify from "dompurify";

export default DOMPurify(window);
