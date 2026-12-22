# Projects

> A project keeps chats together and gives them the same instructions.
> Overview: [architecture.md](architecture.md).

A project belongs to one account: a name (60 characters, unique for the account) and
instructions (4,000 characters). A chat is in one project or none
(`chats.project_id`). Code: `apps/core/src/projects/`, `apps/frontend/src/features/projects/`.

| Route                                         | Role                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects`                           | the projects of the account                                                                                                               |
| `POST /api/projects`                          | `{name}`; 409 `project_name_taken`                                                                                                        |
| `PATCH /api/projects/:id`                     | `{name?, instructions?, updated_at}`; `updated_at` is the version the edit started from, 409 `project_changed` when another one is stored |
| `DELETE /api/projects/:id?chats=keep\|delete` | `keep` (default): the chats leave the project; `delete`: its active chats go with it, archived ones are kept                              |
| `PUT /api/saved/chats/:chat_id/project`       | `{project_id}`, `null` to take the chat out                                                                                               |

`POST /api/saved/chats/new` takes a `project_id`, and each row of the chat list carries it: the
interface counts and lists the chats of a project from that list.

**Cap on active chats.** `max_recent_chats` counts the chats outside a project only: a chat of a
project is never deleted automatically. Out of a project it counts again: the chats beyond the cap
are then archived, not deleted, and the answer of the route says how many (`archived`).

**What the model receives.** A `<project>` block (name, instructions) before the memory, in the
system head, frozen for the conversation. A change (instructions, chat moved) is announced once
after the next question, so the prompt prefix cache stays valid; see [memory.md](memory.md).
Subagents receive their instructions from the assistant, not the project block.
