// SPDX-License-Identifier: MIT
/** apps/core/src/memory/fournisseur.ts — fournisseurs de mémoire (interface et fournisseur intégré Markdown au bloc figé par tour), port de _provider.py et _builtin_provider.py. */
import path from "node:path";

import { noteParts, safeSlice } from "@elpis/common";
import { neutraliserMarqueursTour } from "@elpis/security";

import { origins } from "./journal";
import { isoDay } from "./time";
import { joinLines } from "./magasin";
import { isProjectFolder, storeFor } from "./portee";

/** Stratégie de mémoire branchable ; ses crochets ne doivent pas lever (la mémoire ne bloque jamais la conversation). */
export abstract class MemoryProvider {
  abstract readonly name: string;

  /** Fournisseur tiers (un seul actif à la fois). */
  get isExternal(): boolean {
    return false;
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async initialize(_sessionId: string): Promise<void> {}

  /** Bloc statique du début de session ; `""` = rien. */
  async systemPromptBlock(): Promise<string> {
    return "";
  }

  async syncTurn(_userContent: string, _assistantContent: string, _sessionId = ""): Promise<void> {}

  async onMemoryWrite(_action: string, _target: string, _content: string): Promise<void> {}

  async onSessionEnd(_messages: readonly Record<string, unknown>[]): Promise<void> {}

  async shutdown(): Promise<void> {}

  getToolSchemas(): Record<string, unknown>[] {
    return [];
  }

  async handleToolCall(_toolName: string, _args: Record<string, unknown>): Promise<string> {
    return "";
  }
}

export interface ReglagesFournisseur {
  memoryLimit: number;
  userLimit: number;
}

/** The dates are the journal's; a note older than the journal has none. */
const NOTES_GUIDE =
  "Dates (and Git commits) before notes are added by the system: never write them. When the files or the user contradict a note, correct the note.";

/** Characters of a project's notes shown whole, then as titles: the announcement of a change stays under `ANNONCE_MEMOIRE_MAX`. */
const WHOLE_BUDGET = 3000;
const TITLES_BUDGET = 2500;
const TITLE_MAX = 120;
/** `[id] (date, commit)` before a note. */
const SYSTEM_MARKS = /^\[[^\]]*\] (?:\(\d{4}-[^)]*\) )?/u;

/** Notes of a project within a budget: the important ones then the latest are whole, the others by their first line, grouped by folder, the rest is counted. */
export function showWithinBudget(lines: readonly string[], marks: readonly string[]): string {
  const latest = lines
    .map((line, i) => {
      const { important, folder } = noteParts(line.replace(SYSTEM_MARKS, ""));
      return { line, i, mark: marks[i] ?? "", important, folder };
    })
    .sort(
      (a, b) =>
        Number(b.important) - Number(a.important) ||
        (a.mark === b.mark ? b.i - a.i : a.mark < b.mark ? 1 : -1),
    );
  const whole = new Set<number>();
  const titles: { title: string; folder: string }[] = [];
  let left = WHOLE_BUDGET;
  let room = TITLES_BUDGET;
  let hidden = 0;
  for (const { line, i, folder } of latest) {
    const first = line.split("\n", 1)[0] ?? "";
    const title = first.length > TITLE_MAX ? `${safeSlice(first, 0, TITLE_MAX)}…` : first;
    if (line.length <= left) {
      whole.add(i);
      left -= line.length;
    } else if (title.length <= room) {
      titles.push({ title, folder });
      room -= title.length;
    } else hidden += 1;
  }
  const shown = joinLines(lines.filter((_, i) => whole.has(i)));
  const more = hidden ? `\n(${hidden} older notes not listed)` : "";
  return titles.length + hidden === 0
    ? shown
    : `${shown}\n\nOther notes, by title only; open one with \`memory\` action=read before you use or replace it:\n${titles
        .sort((a, b) => a.folder.localeCompare(b.folder))
        .map((x) => x.title)
        .join("\n")}${more}`;
}

/** Day each note was written, and commit of the project then; `""` when the journal does not know. */
async function noteMarks(memDir: string, kind: string, entries: readonly string[]): Promise<string[]> {
  return (await origins(memDir, kind, entries)).map((o) => {
    const day = typeof o?.ts === "number" ? isoDay(o.ts) : "";
    return day && o?.commit ? `${day}, commit ${o.commit}` : day;
  });
}

/** USER.md (par compte) et MEMORY.md (par portée) rendus en un bloc aux marqueurs de tour inertes, capturé une fois à `initialize` puis figé. */
export class MarkdownMemoryProvider extends MemoryProvider {
  readonly name = "builtin";
  private readonly username: string | null;
  private readonly scopeKey: string | null;
  private readonly sandboxDir: string;
  private readonly limites: ReglagesFournisseur;
  private bloc: string | null = null;

  constructor(
    username: string | null,
    scopeKey: string | null,
    sandboxDir: string,
    limites: ReglagesFournisseur,
  ) {
    super();
    this.username = username;
    this.scopeKey = scopeKey;
    this.sandboxDir = sandboxDir;
    this.limites = limites;
  }

  override async initialize(_sessionId: string): Promise<void> {
    this.bloc = await this.rendre();
  }

  /** Bloc figé, ou rendu à la volée si `initialize` n'a pas été appelé. */
  override async systemPromptBlock(): Promise<string> {
    return this.bloc ?? (await this.rendre());
  }

  private async rendre(): Promise<string> {
    const magasin = (kind: string) =>
      storeFor(kind, this.username, this.scopeKey, this.sandboxDir, this.limites);
    const render = (kind: string): Promise<string> => {
      const store = magasin(kind);
      const folder = path.dirname(store.path);
      return store.renderBlock(
        (entries) => noteMarks(folder, kind, entries),
        isProjectFolder(folder) ? showWithinBudget : undefined,
      );
    };
    const parties = [await render("user"), await render("memory")].filter((p) => p);
    return parties.length === 0
      ? ""
      : neutraliserMarqueursTour(`# Memory (snapshot)\n\n${NOTES_GUIDE}\n\n${parties.join("\n\n")}`);
  }
}
