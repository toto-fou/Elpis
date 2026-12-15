# Skills

> The skill loader.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Skills: the loader

`apps/core/src/skills/bibliotheque.ts` — three sources merged by precedence **user >
learned > global** (learned drafts never reach the model). Global = the instance library
(`skills.dir`, default `user_db/global_skills/`, with `learned/`) over the read-only shipped
library `apps/core/skills/`: an instance copy shadows the shipped skill of the same id
(origin `shipped`, `modified` or `instance` in the summaries).

Skills are a **native family**, like tasks and memory: every conversation, routine and
subagent gets the index and the `skill_*` tools whatever tool categories are ticked (the
`skill` category is hidden from the tools panel). With MCP off the skills stay, but
`skill_run_script` is refused: nothing runs in the sandbox. Writing a skill is for the
chat only: routines, subagents (policy `deny_for`) and ephemeral chats cannot.

The system message carries the **index** (every root skill's name and description, by
domain); the model loads a body with `skill_get`. **Attached** skills (pinned in a chat,
attached to a routine) come with their full body, then the sub-skills of an attached
package; those that do not fit `skills.char_budget` are named for `skill_get`.

**Agent tools** (`skills/outils.ts`). `skill_get` and `skill_read_file` read any visible skill;
`skill_save` creates (`mode: create`), updates (`update`: omitted fields kept; a shared skill is
first copied to the personal store) or restores (`restore`) a personal skill, and writes or removes
its bundled `files` in the same call; `skill_delete` deletes a personal skill. Every check runs
before the first write (the files as one batch: a file under a file, the same path twice, at most
500 files and 25 MiB per skill): a refused call changes nothing, and an update that changes
nothing writes nothing. `create` never lands on a place taken (a folder, a legacy file, a skill
used as domain). Before an update or a delete, the replaced version is kept, one per skill, as
`<user_dir>/.previous/<account>/<path>.zip` (written whole; outside the store: never copied to the
sandbox nor pushed to the tool host; purged with the account), which `restore` swaps back, never
over a place taken; a deletion from the interface removes the kept versions of what it deleted. A
shared skill is updated through a personal copy, made all at once, without the links that leave
its folder. Every tool resolves a name the same way (`resoudreSkill`: id, name, `domain/name`,
then slug, never an empty one). A description holds 1 to 1024 characters without `<` or `>`, as
in the Agent Skills format, and reads back as written (not quoted, not `null`, a number…): longer
is refused, never cut.

| Setting | Default | Role |
|---|---|---|
| `skills.index_budget` | 8000 | Characters of the index: beyond, descriptions are shortened evenly, then dropped, then the last names give way to a count (0 = no limit) |
| `skills.char_budget` | 12000 | Characters of the attached bodies |

A skill is a **folder**: `[<domain>/]<name>/SKILL.md` + `scripts/`,
`references/`, `assets/`. **Packages** can contain sub-skills
(`parent/child`): only level-0 skills appear in the index, sub-skill
bodies load on demand via `skill_get`.

**Personal store outside the sandbox**: `USER_SKILLS_DIR/<user>/` is the source of
truth; the sandbox only contains a **working copy**, re-synchronized on
every write and self-repaired by `skill_get`. Previously skills lived
in `<sandbox>/skills/`, mounted RW in the container — a model `rm -rf`
destroyed the library.

**Atomic writes**: in-process `RLock` + inter-process `elpis.verrou.v1.1` lock
(`SKILLS_FILELOCK=1`). The check and the write are in the same critical
section.

Shipped library (`apps/core/skills/`): only the assistant skills (`create-a-skill`, `create-a-routine`, `create-an-agent`, `appearance`); the
business skills are those of the accounts or the admin. ⚠ Do not bundle an orphan `.md`; purge the
`__pycache__` before packaging.

**Creation assistants.** On the frontend, `features/chat/core/assistants.ts` describes each assistant (scoping
fields, tool categories, pinned skill, opener); a single `FormulaireAssistant` and a single `lancerAssistant`
serve them. In the core, `routine_save` and `ask_user` are **built-in tools of the turn** (like `generate_image`,
`task`), with no MCP family: `tools/builtin/routine.ts` creates a routine **always paused** through the
shared validation `routines/validation.ts` (the form's), with only the known local categories and
no external server; `tools/builtin/question.ts` shows the questionnaire. `routine_save` is offered when
tools are active, outside plan mode, and the `routine_tool_enabled` setting is not unchecked; `ask_user` as soon as
tools are active, plan mode included. Neither is offered to an ephemeral turn (Studio). They are
hard-refused, whatever the registry: `deniedForRoutine` adds them to the `deny_for` policy, and
`OUTILS_JAMAIS_SOUS_AGENT` as well as the subagents' deny list rule them out.

**Agent assistant.** The `agent` entry of `ASSISTANTS` (name, mission, tools, constraints) pins the shipped skill
`create-an-agent`; the Agents page opens it through the header's Assistant button and through a card
as long as no personal agent exists. The `fonction:agents` prerequisite of `manquantes` reads `features`: with subagents
turned off by the administrator, a toast says the agent will be drafted without being saved. In the core,
`tools/builtin/agent-save.ts` (`agent_save`) checks the sheet in English (name outside shipped and reserved names,
non-empty persona and description, known local categories, `mcp_server_ids` among the account's servers open
to agents, bounded budgets, thinking), then passes it to `validateCustomAgents`, the validation of PUT
`/api/settings`, and writes it to the account's `custom_agents` with `enabled: false`, under `mergeUserSettings`. A name
already taken is refused (`agent_exists`) unless `replace: true`, which replaces the whole sheet (agent disabled, web
session back to private: the result's note says so); beyond `CUSTOM_AGENTS_MAX`, `agents_limit`. It is offered
when tools are active, outside plan mode, ephemeral turns and wake-up turns (`job_wake`: an injection read in
a job event does not rewrite an account's agent), if `AGENTS_ENABLED` is true (the account's
checkbox does not enter into it: a disabled agent is created even with subagents off), and hard-refused to subagents
(`OUTILS_JAMAIS_SOUS_AGENT`, deny list) and to routines (`deniedForRoutine`). Under its result,
the "Open in Agents" action (`elpis:ouvrir-agent`) reopens the Agents page, which re-reads the settings, on the agent's
sheet.

**Skin assistant.** The `apparence` entry of `ASSISTANTS` pins the shipped skill `appearance` (no tool category:
skills are native and `ask_user` is a generic built-in); the model answers with a
` ```elpis-skin ` block of tokens. `chat/render/carte-skin.ts` turns it into a card (final answer
only) that calls `/api/skins/perso/verifier` once per content; Import and Import and apply are
clicks (`settings/personal-skins.ts`, the only client of these routes, also used by Settings › My skins).
The `SkinPreview.vue` modal reads the skill's `assets/apercu.html` through
`/api/skills/file`, injects the server-validated stylesheet into it and shows it in two `/apercu-code` iframes via
`ouvrirApercu()` (the handshake shared with the HTML block preview): no return bridge, the contrast
table is rendered by the application. The `elpis:skins-perso` events (list reloaded, skin to apply) and
`elpis:skin-correction` (message to the chat) link the card's DOM to the root.
