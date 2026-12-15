// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/summary-sections.ts — a compaction summary split into titled sections for display: the compactor's fixed English headings read in the account's language, any other heading kept as written. */
import { t } from "../../../platform/i18n.ts";
import type { TextKey } from "../../../platform/i18n.ts";

/** A run of text, inline code or not. */
export interface SummaryPart {
  code: boolean;
  text: string;
}

/** One line of a section: a bullet or a sentence. */
export interface SummaryLine {
  bullet: boolean;
  parts: SummaryPart[];
}

/** A titled section of the summary (title empty for text before the first heading). */
export interface SummarySection {
  title: string;
  lines: SummaryLine[];
}

const HEADINGS: Readonly<Record<string, TextKey>> = {
  goal: "chat:compaction.section.goal",
  "constraints & preferences": "chat:compaction.section.constraints",
  done: "chat:compaction.section.done",
  "in progress": "chat:compaction.section.in_progress",
  blocked: "chat:compaction.section.blocked",
  "key decisions": "chat:compaction.section.decisions",
  "next steps": "chat:compaction.section.next_steps",
  "critical context": "chat:compaction.section.context",
  "relevant files": "chat:compaction.section.files",
};

const HEADING = /^#{2,3}\s+(.+)$/u;
const BULLET = /^[-*•]\s+/u;
// A line that is only an XML tag: the wrapper of summaries written before the anchored format.
const LONE_TAG = /^<\/?[\w-]+>$/u;

/** The sections of a summary; a heading with no line of its own (`## Progress` before its `###`) is dropped. */
export function summarySections(summary: string): SummarySection[] {
  const sections: SummarySection[] = [];
  for (const raw of summary.split(/\r?\n/u)) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (heading) {
      const name = heading[1]!.trim();
      const key = HEADINGS[name.toLowerCase()];
      sections.push({ title: key ? t(key) : name, lines: [] });
      continue;
    }
    if (!line || line.startsWith("```") || LONE_TAG.test(line)) continue;
    if (!sections.length) sections.push({ title: "", lines: [] });
    const bullet = BULLET.test(line);
    sections.at(-1)!.lines.push({ bullet, parts: inlineParts(line.replace(BULLET, "")) });
  }
  return sections.filter((s) => s.lines.length > 0);
}

/** Text split on backticks into plain and code runs, bold markers removed. */
function inlineParts(text: string): SummaryPart[] {
  return text
    .replaceAll("**", "")
    .split("`")
    .map((part, i) => ({ code: i % 2 === 1, text: part }))
    .filter((p) => p.text !== "");
}
