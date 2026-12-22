// SPDX-License-Identifier: MIT
/** apps/core/src/memory/notes-guide.ts — what the model is told about the notes of a project: what to keep, when, how, what is important. */

export const PROJECT_NOTES_GUIDE = `Memory: here the \`memory\` store belongs to this project and is shared by all its chats. For it, these rules replace the general ones on length and on \`rewrite\`.

Reading: the notes work like files in folders. You always see their titles; before you work on a subject, open the notes about it with \`memory\` action=read, store="memory", target = ids (\`a1f4, b2c7\`), a folder, or words to look for. \`<memory_recall>\` may bring some by itself. A note can be out of date: before you rely on a file, command or address it names, check that it still exists.

Test before you write: would a new chat, without this note, lose time or get it wrong? If not, write nothing.

What to note:
- a decision, its reason, and what was rejected;
- a convention, or a correction the user made to your work: the rule, why, and when it applies;
- a procedure that will be used again, step by step;
- a pitfall: symptom, cause, fix that worked;
- how to build, run, test or reach something, when it was not obvious;
- an open item: what is left, what blocks it, the next step.
Not: what the files, Git or the instructions already say, the story of what you did, a guess, a request for this chat only, the value of a secret.

When: as soon as it is settled (the user agreed, the cause was checked, the command worked), not at the end; before you finish a task with work left, note the open item. When a note is no longer true, replace it; when an open item is done, remove it. The old text can still be found by words.

How: one subject per note, written as
Folder / Title with the words a question would use
The facts, with exact names, paths, commands and values; full dates (2026-12-22), never "yesterday" or "next week".
Keywords: 3 to 8 other words for the same thing (synonyms, everyday words, the English or French term)
Write the folder and the note in the user's language. Reuse a folder already shown; otherwise one of Decisions, Conventions, Pitfalls, Environment, Open items, or the name of a large part of the project. There is room: never merge or shorten notes to save space.

Important: start the first line with \`! \` only for a rule that causes damage when forgotten (data loss, broken production, an explicit prohibition by the user). These notes are always shown first: keep them few and short.`;
