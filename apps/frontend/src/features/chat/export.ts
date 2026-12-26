// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/export.ts — exports a conversation as JSON, Markdown, text or PDF (print window). */
import * as marked from "marked";

import { formatDate } from "../../platform/format";
import { t } from "../../platform/i18n";
import { escapeHtml, fmtElapsed } from "../../utils/pure-utils.ts";
import { answerText } from "./interrupted.ts";
import { purifier } from "./render/instance.ts";

export type ExportFormat = "json" | "md" | "txt" | "pdf";

export interface ExportedMessage {
  role?: string;
  content?: string | null;
  metrics?: { duration?: number; write_tps?: number | string; model?: string } | null;
  thinking?: string | null;
  attachments?: readonly { name?: string; type?: string }[] | null;
}

interface ExportedConversation {
  messages: readonly ExportedMessage[];
  titre: string;
  chatId: string;
  utilisateur: string;
  assistant: string;
}

/** Downloads a Blob: anchor in the document and deferred revoke (otherwise Firefox aborts silently). */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Markdown to purified HTML: the print window has the same origin as the application. */
function toHtml(text: string): string {
  return purifier()(marked.parse(text) as string);
}

function exportPdf(c: ExportedConversation): void {
  const title = escapeHtml(c.titre);
  const user = escapeHtml(c.utilisateur);
  const asst = escapeHtml(c.assistant);
  const rows = c.messages
    .filter((m) => m.role && m.content)
    .map((m) => {
      const isUser = m.role === "user";
      const html = toHtml(m.content || "");
      const bg = isUser ? "#f0f4ff" : "#ffffff";
      const border = isUser ? "#c7d2fe" : "#e2e8f0";
      const duration = fmtElapsed(m.metrics && m.metrics.duration);
      const metrics = m.metrics
        ? '<div style="font-size:10px;color:#94a3b8;margin-top:6px">' +
          escapeHtml(m.metrics.write_tps || "") +
          " t/s · " +
          escapeHtml(duration) +
          " · " +
          escapeHtml(m.metrics.model || "") +
          "</div>"
        : "";
      return (
        '<div style="margin-bottom:20px;padding:16px;background:' +
        bg +
        ";border:1px solid " +
        border +
        ';border-radius:12px;"><div style="font-weight:700;font-size:12px;color:#475569;margin-bottom:8px;text-transform:uppercase;letter-spacing:.05em">' +
        (isUser ? user : asst) +
        '</div><div style="font-size:14px;color:#1e293b;line-height:1.6">' +
        html +
        "</div>" +
        metrics +
        "</div>"
      );
    })
    .join("");
  const w = window.open("", "_blank");
  if (!w) return;
  const date = formatDate(new Date(), {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  w.document.write(
    '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>' +
      title +
      '</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:820px;margin:40px auto;color:#1e293b;background:#fff}h1{font-size:20px;font-weight:800;color:#0f172a;margin-bottom:4px}.meta{font-size:12px;color:#94a3b8;margin-bottom:32px}pre{background:#1e293b;color:#e2e8f0;padding:12px;border-radius:8px;overflow-x:auto;font-size:12px}code{font-family:monospace;font-size:13px;background:#f1f5f9;padding:2px 5px;border-radius:4px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #e2e8f0;padding:8px}@media print{body{margin:0}@page{margin:20mm}}</style></head><body><h1>' +
      title +
      '</h1><div class="meta">' +
      escapeHtml(t("chat:page.export.pdf_meta", { date, count: c.messages.length })) +
      "</div>" +
      rows +
      "</body></html>",
  );
  w.document.close();
  w.focus();
  // Printing started from here (same origin): the about:blank window inherits the page CSP, with no inline script.
  const printNow = (): void => {
    setTimeout(() => w.print(), 150);
  };
  if (w.document.readyState === "complete") printNow();
  else w.addEventListener("load", printNow, { once: true });
}

export function exportChat(format: ExportFormat, chat: ExportedConversation): void {
  if (!chat.messages.length) return;
  const c = {
    ...chat,
    messages: chat.messages.map((m) => (m.content ? { ...m, content: answerText(m.content) } : m)),
  };
  const roleName = (m: ExportedMessage): string => (m.role === "user" ? c.utilisateur : c.assistant);
  if (format === "json") {
    const data = {
      title: c.titre,
      exported_at: new Date().toISOString(),
      messages: c.messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.metrics ? { metrics: m.metrics } : {}),
        ...(m.thinking ? { thinking: m.thinking } : {}),
        ...(m.attachments ? { attachments: m.attachments.map((a) => ({ name: a.name, type: a.type })) } : {}),
      })),
    };
    downloadBlob(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      "chat_" + c.chatId + ".json",
    );
  } else if (format === "md") {
    let md = "# " + c.titre + "\n\n";
    for (const m of c.messages) md += "### " + roleName(m) + "\n" + m.content + "\n\n---\n\n";
    downloadBlob(new Blob([md], { type: "text/markdown" }), "chat_" + c.chatId + ".md");
  } else if (format === "txt") {
    let txt = c.titre + "\n" + "=".repeat(c.titre.length) + "\n\n";
    for (const m of c.messages) txt += "[" + roleName(m) + "]\n" + m.content + "\n\n";
    downloadBlob(new Blob([txt], { type: "text/plain" }), "chat_" + c.chatId + ".txt");
  } else if (format === "pdf") {
    exportPdf(c);
  }
}
