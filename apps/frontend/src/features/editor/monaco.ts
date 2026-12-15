// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/monaco.ts — Monaco as ESM: workers shipped by Vite, global `window.monaco` set for legacy scripts. */
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";

export type Monaco = typeof monaco;

declare global {
  interface Window {
    monaco?: Monaco;
  }
}

/** Worker per language, generic editor otherwise (same split as the AMD loader). */
function createWorker(language: string): Worker {
  if (language === "json") return new JsonWorker();
  if (language === "css" || language === "scss" || language === "less") return new CssWorker();
  if (language === "html" || language === "handlebars" || language === "razor") return new HtmlWorker();
  if (language === "typescript" || language === "javascript") return new TsWorker();
  return new EditorWorker();
}

/** Declares the workers then publishes the API; idempotent. */
export function installMonaco(): Monaco {
  const target = self as unknown as { MonacoEnvironment?: monaco.Environment };
  target.MonacoEnvironment ??= { getWorker: (_id: string, language: string) => createWorker(language) };
  window.monaco ??= monaco;
  return window.monaco;
}
