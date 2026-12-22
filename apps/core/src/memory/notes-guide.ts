// SPDX-License-Identifier: MIT
/** apps/core/src/memory/notes-guide.ts — what the model is told about the notes of a project: what to keep, when, how, what is important. */

export const PROJECT_NOTES_GUIDE = `Memory: here the \`memory\` store belongs to this project and is shared by all its chats. For it, these rules replace the general ones on length and on \`rewrite\`.

Reading: the notes work like files in folders. You always see their titles; before you work on a subject, open the notes about it with \`memory\` action=read, store="memory", target = ids (\`a1f4, b2c7\`), a folder, or words to look for. \`<memory_recall>\` may bring some by itself. A note can be out of date: before you rely on a file, command or address it names, check that it still exists.

Test before you write: would a new chat, without this note, lose time or get it wrong? If not, write nothing.

Folders, each for one question:
- Decisions: why was this chosen? The choice, its reason, what was rejected.
- Rules: what must always or never be done? Conventions, prohibitions, corrections the user made to your work: the rule, why, when it applies.
- Architecture: how is it built, where is what? Only what the code does not show by itself.
- Environment: where does it run, with what? Servers, ports, versions, tools, access.
- Procedures: how is it done, step by step? Commands to run, test, release, restore, prepare a report.
- Incidents: what broke, how was it fixed? Symptom, cause, fix that worked.
- Domain: what must be known of the field and the people? Vocabulary, business rules, clients, contacts.
Between two folders: a lesson stays in its incident, with a note in Rules only if it applies elsewhere; a command goes in Procedures, an address or a version in Environment.
Do not note: what the files, Git or the instructions already say, the story of what you did, what is left to do, a guess, a request for this chat only, the value of a secret.

When: as soon as it is settled (the user agreed, the cause was checked, the command worked), not at the end. When a note is no longer true, replace it. The old text can still be found by words.

How: one subject per note, written as
Folder / Title with the words a question would use
The facts, with exact names, paths, commands and values; full dates (2026-12-22), never "yesterday" or "next week".
Keywords: 3 to 8 other words for the same thing (synonyms, everyday words, the English or French term)
Write the note in the user's language, the folder as named above or as another folder already shown: you cannot create one. There is room: never merge or shorten notes to save space.

Important: start the first line with \`! \` only for a rule that causes damage when forgotten (data loss, broken production, an explicit prohibition by the user). These notes are always shown first: keep them few and short.`;
