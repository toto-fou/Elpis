# Projects

> A project keeps chats together and gives them the same instructions, memory and folder.
> Overview: [architecture.md](architecture.md).

A project belongs to one account: a name (60 characters, unique for the account),
instructions (4,000 characters) and a sandbox folder (optional). A chat is in one project or none
(`chats.project_id`). The interface and the API know a project by a random id (`projects.public_id`); its number stays inside the server, as the key of its chats and of its memory. Code: `apps/core/src/projects/`, `apps/frontend/src/features/projects/`.

| Route                                         | Role                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects`                           | the projects of the account                                                                                                                        |
| `POST /api/projects`                          | `{name}`; 409 `project_name_taken`                                                                                                                 |
| `PATCH /api/projects/:id`                     | `{name?, instructions?, folder?, updated_at}`; `updated_at` is the version the edit started from, 409 `project_changed` when another one is stored |
| `DELETE /api/projects/:id?chats=keep\|delete` | `keep` (default): the chats leave the project; `delete`: its active chats go with it, archived ones are kept                                       |
| `PUT /api/saved/chats/:chat_id/project`       | `{project_id}`, `null` to take the chat out                                                                                                        |

`POST /api/saved/chats/new` takes a `project_id`, and each row of the chat list carries it: the
interface counts and lists the chats of a project from that list.

**Cap on active chats.** `max_recent_chats` counts the chats outside a project only: a chat of a
project is never deleted automatically. Out of a project it counts again: the chats beyond the cap
are then archived, not deleted, and the answer of the route says how many (`archived`).

**Memory.** The `memory` store of a project's chats is a `MEMORY.md` of their own
(`memory/scopes/<hash of project:<id>>/`): nothing passes from a project to another, nor to
the general notes. `USER.md` stays common. The scope is read from the project of the calling
chat at each call, a subagent takes that of its root chat. In a project, `session_search`
covers the chats of the project only; outside, every chat of the account. The page of the project reads
and edits its notes through `/api/memory/state?project_id=`. An edit started before another write is refused
(409 `memory_changed`). The notes are erased with the project, and by "Erase all" in the memory
settings. A chat moved while the assistant answers writes in its new project from that moment.

**Folder.** `projects.folder`, relative to `/work`; its **Folder** section links an existing folder or
creates it, and opens it in the editor or the terminal. The model is told the
folder and to read its `AGENTS.md` with its own tools: the file is repository content, so it is
never pasted into the system head. The folder is not a boundary: the assistant still reaches the
rest of the sandbox. Unlinking it or deleting the project touches no file.

At the start of each turn the core asks the agent of the sandbox whether the folder is there
(`GET /api/sandbox/git/folder`, `projects/folder.ts`). When it is missing, the project block says so
instead of telling the model to work there; the change, and the return of the folder, are announced
once with the next question. A stopped sandbox is not started for it: the last state seen since the core
started holds, "there" by default. Tool calls are not checked: they fail on their own.

**Notes.** First line `Folder / Title` (`! ` before it: important), details, then an optional `Keywords:` line
(`packages/common/src/note-head.ts`, read by the core and the page). What to note, when and how is told by
`memory/notes-guide.ts`. Seven folders exist in every project (`NOTE_FOLDERS`),
stored in English, shown in the language of the page. Only the user creates others, by an edit; the assistant may then use
them. A note it files elsewhere is kept without folder, and it is given the list.

**Room and recall.** A project keeps up to 60,000 characters of notes. The model sees the important ones, then the latest,
whole and the others by title, grouped by folder, within a budget (`memory/fournisseur.ts`); `rewrite` is refused. At each question, the system
looks for the notes and passages of the project's other chats that cover enough of its words, and joins them as
`<memory_recall>` (`memory/recall.ts`), or nothing. No model is called: BM25 over French and English stems
(`memory/ranking.ts`), so a question that shares no word with a note does not find it. A write also returns the
close notes, for the assistant to replace one that is no longer true. A replaced note stays in the write log
(5,000 writes, each with only what it changed) and a search finds it, marked as no longer current; a removed note is not found, nor are its earlier texts.

**Reading.** `memory` action=read opens notes as files (`memory/reading.ts`): `target` is ids, a folder, a title or
words; without it, every title. One reading gives up to 16,000 characters, the rest by title.

**What the model receives.** A `<project>` block (name, folder, instructions, purpose of the memory) before the memory, in the
system head, frozen for the conversation. A change (instructions, folder, memory, chat moved) is announced once
after the next question, so the prompt prefix cache stays valid; see [memory.md](memory.md).
Subagents receive their instructions from the assistant, not the project block.
