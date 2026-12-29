// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/file-meta.ts — icon, colour and language of a file from its extension (tree and tabs). */
import type { FileMeta } from "./tabs";

interface FileMetaLang extends FileMeta {
  lang: string;
}

const TABLE: Readonly<Record<string, FileMetaLang>> = {
  js: { icon: "ph-file-js", color: "text-yellow-400", lang: "javascript" },
  mjs: { icon: "ph-file-js", color: "text-yellow-400", lang: "javascript" },
  ts: { icon: "ph-file-ts", color: "text-blue-400", lang: "typescript" },
  tsx: { icon: "ph-file-ts", color: "text-blue-400", lang: "typescript" },
  html: { icon: "ph-browsers", color: "text-orange-500", lang: "html" },
  css: { icon: "ph-paint-brush", color: "text-sky-400", lang: "css" },
  json: { icon: "ph-brackets-curly", color: "text-lime-500", lang: "json" },
  py: { icon: "ph-file-py", color: "text-blue-500", lang: "python" },
  sh: { icon: "ph-terminal-window", color: "text-green-500", lang: "shell" },
  md: { icon: "ph-info", color: "text-slate-400", lang: "markdown" },
  txt: { icon: "ph-file-text", color: "text-gray-500", lang: "plaintext" },
  robot: { icon: "ph-robot", color: "text-cyan-600", lang: "robot" },
  docx: { icon: "ph-file-doc", color: "text-blue-400", lang: "plaintext" },
  pptx: { icon: "ph-file-ppt", color: "text-orange-400", lang: "plaintext" },
  xlsx: { icon: "ph-file-xls", color: "text-emerald-400", lang: "plaintext" },
  pdf: { icon: "ph-file-pdf", color: "text-rose-400", lang: "plaintext" },
};

const DEFAULT: FileMetaLang = { icon: "ph-file", color: "text-gray-400", lang: "plaintext" };

export function fileMeta(name: string): FileMetaLang {
  const ext = String(name).split(".").pop()?.toLowerCase() ?? "";
  return TABLE[ext] ?? DEFAULT;
}
