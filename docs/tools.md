# Local MCP tools

Contracts, safety rules and per-family notes of the tools the model calls. Where the code says it, this
page does not repeat it. The browser tool has its own page: [browser-tool.md](browser-tool.md).

The tool host (`apps/toolhost`) itself serves the families ported to
TypeScript (`apps/toolhost/src/mcp/<family>/`, on the MCP server in
`packages/mcp-tools/src/serveur.ts`): `fs`, `shell`, `git`, `browser`,
`desktop`, `skill_run`, `office` (engine `packages/office`, run in threads
of the host). The account-bound families
(`chart`, `memory`, `skill`, `todo`) are served in-process by
main. Each tool is defined once, in TypeScript, next to its family's code (`apps/core/src/…` or
`apps/toolhost/src/mcp/<family>/`): `<family>-tools.ts` holds the text the model reads, the hints and the
shape of the result, `*-arguments-schema.ts` the arguments and their descriptions. The published JSON
Schema is derived from the schema that reads the call (`packages/mcp-tools/src/published-schema.ts`), so
the two cannot disagree. `office` and `desktop` still publish a JSON file (`*.golden.json`).
Each tool carries its category (`meta.category`): the category → tools
mapping travels **in the protocol** and the core reads it directly
from `tools/list`.

**Processing stack** of a call: rate limit → `{ok: false}` envelope
rendered with `isError: true` (the envelope is kept) → completed title.

**Single contract** (`packages/mcp-tools/src/boite.ts`) — one result envelope,
one error shape, one truncation rule, one set of input
coercions:

```
{"ok": true, "todos": [...], "total": 3}
{"ok": false, "error": "bad_path", "message": "path is outside the sandbox",
 "fix": "pass a path relative to the project root",
 "next_action": "call list_files to see what's available"}
```

An error must **teach how to fix itself**: machine-readable `code`, human
`message`, `fix` (how to correct *this* call), `next_action` (what else to
do), `retryable`, plus structured context
(`valid_choices`, `closest`…). The wording can be overridden cold via
`context_config.json › errors.<code>`.

**Output budget** (env): `TOOL_TEXT_BUDGET` (6000 chars). Every truncation
leaves a parsable marker saying what was omitted and how to get the rest — a
tool result is **permanent** context for the rest of the run.

**Inert turn markers**: the text a tool returns to the model (`pw_*` page,
file, command output, third-party MCP server, subagent report,
job events) can carry template markers (`<|im_end|>` from ChatML,
Qwen, gpt-oss Harmony or Llama 3, DeepSeek's `<｜User｜>`, Gemma's `<start_of_turn>`,
`[INST]`, `<think>`…) that llama.cpp, vLLM and SGLang read as real special
tokens once the template is rendered: a document could close the tool's
turn and open a `system` one. `prepareToolResultForModel`
(`context/elagage.ts`), the single point before the emission cap, passes every
result through `neutraliserMarqueursTour` (`packages/common/src/marqueurs-tour.ts`,
re-exported by `@elpis/security`; dependency-free, the interface reuses its
restoration): a zero-width U+2060 word joiner after the first character of the
marker (`<` U+2060 `|im_end|>`), nothing else. The list is **closed, covering
the common families**: ChatML and derivatives, Harmony, Llama 2/3/4, Mistral, Phi, Cohere, DeepSeek,
Gemma (including FunctionGemma and Gemma 4), Qwen/Hermes, GLM (`[gMASK]`, `<arg_key>`),
MiniMax-M2 (`]~!b[`, `]~b]`, `[e~[`, `<minimax:tool_call>`), Seed-OSS (`<seed:…>`),
Nemotron (`<extra_id_N>`, `<SPECIAL_N>`, `<TOOLCALL>`); a template from another
family is not covered until it is added. The text stays readable; ordinary
`<` (code, HTML, generics) and log `[INFO]` are not touched, except `<s>` and `</s>`:
Llama 2 and Mistral markers, which are also the HTML tags for strikethrough text, so they receive the joiner like the others; the function is deterministic and idempotent (the engine's prefix cache
depends on it). The recorded `tool_history` is the version the engine received;
the interface shows the original text live (the `tool_result` event carries the
result before neutralization) and recovers it on reload: `features/chat/tools/segments.ts`
removes the joiner (`restaurerMarqueursTour`) from tool results only, as in live mode, and
copy removes it (response, code block, subagent report, routine output). The
assistant's text is never restored before its Markdown rendering, neither live nor
reloaded: a `<s>` or a `<think>` it quotes stays the same text in both cases. Results of an interrupted batch and job events
go through the same function. Token counting sees the text as sent (one more character
per marker, `llm/tokens.ts` needs no change). `read_file` is
neutralized like the rest (a cloned repository is the most common injection path).
**Argument restoration**: what the model copies from a result into a tool
must get its text back, otherwise the file, command or page written carries an
invisible joiner. It happens in the tool host's central guard
(`ServeurOutils.appeler`, `packages/mcp-tools/src/serveur.ts`) for **all**
local tools (`read_file`, `execute_shell`, `shell_job`, `git_*`, `docx_edit`,
`pptx_edit`, `desktop_*`, `pw_*`, `manage_files`, `skill_run_script`…), then
on the validated values; tools no longer have to do it. The core does not touch it
for the host's tools (`DEFAULT_LOCAL_PYTHON`, `identity: "meta"`): **the tool
host, local or remote, therefore updates together with the core** (like the browser
service), otherwise an older host writes the invisible joiner into files,
commands and pages. In the core,
`executeSingleToolCall` also restores the arguments of **third-party MCP tools** and
built-in ones (`generate_image`, `view_image`, `ask_user`) before sending. Only
`OUTILS_SANS_RESTAURATION` keep the joiner, because what they write ends up in
another turn's prompt: `memory`, `skill_save` (skill body), `todowrite`
(task reminder at the start of a turn), `task` (a subagent's brief), `task_send` (message to a
background subagent), `routine_save`
(routine prompt) and `agent_save` (an agent's persona); `skill_get`, `skill_read_file` and `skill_delete`
only receive names. `skill_save` restores the `files` it writes itself: they are scripts run by
`skill_run_script` or re-read by a tool (result neutralized at emission).
**Restoration limit**: it removes every U+2060 that follows the start of a marker from
the list, including a deliberate U+2060 (an `edit_file` `old_str` copied from a file that
really contains `<` U+2060 `|im_start|>` becomes `<|im_start|>` and does not match there);
the mechanism cannot tell the two apart — that is the price of a stateless joiner.
Results already recorded keep their text in the database; those of a chat predating
neutralization are neutralized when the history is replayed to the model
(`expandHistoryForLlm`, idempotent: a recent result keeps its bytes, an old one
changes the cache prefix once).
**Neutralization at render time**: argument restoration lets the stores the
model fills through its arguments (or a page fills through its names) carry the raw
text; every render that re-injects such a store into a prompt therefore neutralizes its
markers (same function, idempotent and deterministic: the prefix does not move):
the AX memory learned from `pw_act`/`pw_chain` and from pages (`buildAxMemoryBlock`, suffix of
the question), memory (`turnMemoryBlock`), the skills index and bodies
(`buildSkillsBlock`, also for children and routines), the `<todo_status>` reminder, the summary
and compaction ledger (`formatSummaryAsSystemMessage`) and their input
(`serializeForCompression`), a subagent's brief (`task`), a routine's prompt and context
(including an upstream routine's output and the triggering event, delivered in a
`<routine_event>` block announced as untrusted, where every `<` of the third party becomes `&lt;`), the chat title
input. Job events, tool results (including `pw_memory`,
`session_search`, `skill_get`) and subagent reports already go through
`prepareToolResultForModel`; desktop memory anchors (`desktop_*`, query to
element identifier) are never rendered as text in a prompt. Limit: call
arguments that the model itself wrote and that come back in the history
sent to the engine stay as it emitted them.
**Catalog.** The `<family>-tools.ts` files next to each family's code (and the JSON file of `office` and
`desktop`) are the single list of the tools. Not in that list,
because the core builds them **per turn**: `task`, `task_status`, `task_wait` and `task_send` (subagents),
`ask_user` (questionnaire above the input bar; refused to subagents), `routine_save` (routine created
paused, `routine_tool_enabled` setting), `agent_save` (personal agent saved disabled), `generate_image`,
`edit_image` and `view_image`. `todowrite` is
in the **hidden** `task` category.

**Call arguments.** What a call meets before the tool runs, in this order:

1. **Decoding by the loop** (`apps/core/src/loop/dispatch-outils.ts`). The arguments are read as
   JSON with every integer beyond 2^53 kept exact (as a `bigint`, written back as its digits
   in the history), up to 4,300 digits. Longer integers cannot be read exactly: the call is refused. The decoded value
   may nest at most 1,000 levels (`CALL_ARGUMENTS_MAX_DEPTH`, counted by `nestedDeeperThan`
   in `packages/contracts`); deeper, the call is refused. A refusal reaches the model as text that names the limit and the
   argument at fault, for example `argument 'content' of 'write_file' is nested more than 1,000 levels deep
   — tool NOT executed; resend it with less nesting` (or `holds an integer of more than 4,300
   digits ... shorter numbers`). The tool does not run, and the call stays in the history with
   `{}` as arguments so that no later request carries them.
2. **Shape by schema** (`packages/mcp-tools/src/tool-arguments-schema.ts`). Each tool has an
   argument schema that refuses unknown names, a missing required one and a wrong form; the model
   gets one `invalid_argument` envelope naming up to 20 issues (the others counted) and the accepted
   names. An argument typed as an integer accepts `5`, `5.0` or text of digits, and refuses an
   integer beyond 2^53 (a free-form value, such as the data of a chart or an Office document,
   keeps it exact instead).

## Files (`fs`)

Six deliberately broad tools rather than fifteen narrow ones: `read_file`,
`write_file`, `edit_file` (string replacement tolerant of CRLF/BOM),
`list_files`, `manage_files` (copy/move/delete/mkdir/chmod), and `code`
(code intelligence — definitions, references, symbols,
`apps/toolhost/src/mcp/fs/code/`).
`read_file` refuses a PDF or an Office file without naming the tool that reads it, which may be switched off: the
assistant never hears of such a tool. A document attached to a chat message is one of these files: the page copies it to
`/work/attachments/<chat>/<date>_<time>/` when the message leaves, and the message only carries its place. When the chat is
deleted, the core has the host erase that folder and what the file history kept of it (`POST /api/internal/sandbox/erase-attachments`); a
failure is logged and the files stay. An archived chat keeps its files.

All operations run in the user's sandbox, through the
agent of their container; paths are brought under `/work` by the tool
host, links resolved by the agent.

## Terminal (`shell`)

`execute_shell(command, cwd?, timeout_sec?, stdin?, env?, save_stdout?)` —
execution **in the user's Docker container** via `bash -c`.

**No application policy.** The shell validation gate has been **removed**:
the container *is* the boundary (`docker exec -u 10001:10001`, network [through the host](sandbox.md#network-path),
only the necessary capabilities, memory/CPU/PID limits).
All bash features are available.

**Live terminal**: output is streamed as it arrives in notifications (`liveNotify`,
`shell_output` events). ⚠ The stream must be closed (`FluxShell.fermer()`, awaited)
**before** returning the tool result, otherwise the last chunks are lost.

## Git (`git`)

Repositories in the user's sandbox. Tools grouped by intent rather than
by command: querying (`git_query`, `git_inspect`, `git_rf`), writing
(`git_write` for files, `git_action` for branches, staging and remote sync),
workflow (`git_start_work` → `git_commit` → `git_submit` / `git_abandon`), and
`git_clone`. No git tool takes a credential: clone, push, pull
and `git_submit` use the token of the account's Git account for the exact host, and when one is
missing the error tells the model to ask the user to add it in Settings › Secrets › Git accounts.

`git_submit` opens the PR/MR via the provider resolved from the Git connector. It
is never offered to a subagent (`OUTILS_JAMAIS_SOUS_AGENT`): the `pr` agent
prepares the branch and commit, the parent publishes (see "Subagents").
Local command timeout: `APP_GIT_TOOL_TIMEOUT_S` (60 s); network
commands have their own budget (120 s).

> Git runs in the container, through the agent (`POST /v1/git`): repositories are
> created under the sandbox UID, with no privilege widening on the host side.

## Screen control (`desktop`)

Drives a `desktop-agent` installed on a VM (Windows pywinauto / Linux
AT-SPI). Cycle: `desktop_session` → `desktop_observe` → `desktop_act` →
`desktop_wait`.

- **Observation scope** by default: `focus` (only the foreground
  window) — the least noisy for 30-120B models. Can be widened per call
  (`monitor`, `desktop`).
- **Full element list by default** (`DESKTOP_MAX_ELEMENTS = 0`):
  truncating hid elements the model needed. The importance-aware
  cap is **opt-in**.
- **Vision gating**: if the a11y tree exposes ≥ `VISION_A11Y_SKIP_MIN` elements
  and no explicit grounding is requested, the (expensive) visual detection is
  **skipped**. It remains the safety net for surfaces without a11y (canvas, games).
- **`desktop_shell`** runs on the target VM, which has **no isolation** and
  whose agent only checks a shared token (LAN) → full privilege. Operator kill switch:
  `APP_DESKTOP_DISABLE_SHELL=1` on the app side (hides the tool) **and**
  `DESKTOP_DISABLE_SHELL=1` in the agent's env (blocks execution, 501).
- **Mutating** endpoints are never replayed on a network error (risk of a
  double action); only idempotent endpoints are
  (`DESKTOP_TRANSPORT_RETRIES`).

## Charts, memory, skills, todo

- **`chart`** — one tool per chart type (`chart_<type>`, 30 including
  `chart_table`), served by main. The model supplies rows;
  `apps/core/src/charts/moteur/` reads them
  tolerantly (case, synonyms, numbers as text), builds an Apache
  ECharts option as pure JSON and returns an `!id`; rendered by
  `apps/frontend/src/features/chat/render/charts.ts` (ECharts, loaded at the first
  chart).
- **`office`** (tool host) — Word, PowerPoint and Excel files **in the sandbox**, eleven tools by
  intent: create, read and edit for each format (`docx_*`, `pptx_*`, `xlsx_*`),
  `office_export` (PDF) and `pdf_read` (text of a PDF, by whole pages: `pdftotext` in the sandbox). The engine is a TypeScript package, `packages/office`: it reads and
  writes Open XML itself, bytes in, bytes out, and knows neither the sandbox nor the network. It
  runs in threads of the host (`apps/toolhost/src/office/engine/`: one call per thread, kept warm
  for the next, ended when the call is given up, lasts too long or needs too much memory). The
  family (`apps/toolhost/src/mcp/office/`) brings it the files: a call reads its file through the
  agent and writes it with `write_file`'s guarded write (editor lock, history); an edit only
  writes if the file has not changed since it was read (`concurrent_modification`), a creation
  replaces. The return carries `files_changed`, hence the "modified files" card.
  Word content in Markdown (`!id`, `> [!NOTE]`, `[TOC]`, `\newpage`, captions and references),
  slides `{layout, …}`, sheets `{name, data | source | pivot, formulas, totals, charts, …}`, all
  read tolerantly: what was understood another way comes back in `fixes`, what could not be done
  in `warnings`. An edit is a list of operations, all understood before the first one is done;
  blocks, slides and shapes keep the numbers they had before the call. Charts are given by their values (a
  ` ```chart ` block, `chart: {type, x, series}`), native and editable, or come from the
  `chart_*` tools: native, editable ones for the kinds Office has, `chart_table` / `chart_kpi` as
  a table or cards, the others drawn as shapes from the SVG of ECharts (`apps/frontend/dist/echarts-ssr.cjs`,
  a bundle built by `apps/frontend/build-ssr.mts` with the chat's theme, in the language of the file). Images,
  templates and data files: sandbox paths only; archive checked before opening (zip bomb); a file
  saved under a plain name (`.docx`, `.pptx`, `.xlsx`) carries no macros. The PDF is drawn
  by the engine too (`packages/office/src/pdf/`), from .docx, .pptx and .xlsx.
  Charts are read from the `chart` family cache (`<tmp>/elpis_charts`,
  or `CHART_CACHE_DIR`): a remote tool host must share this folder
  with the app, otherwise an `!id` cannot be found.
- **`memory`** (main) — `memory` (read; add/replace/remove/rewrite targeted by short
  id or normalized substring) and `session_search` (full-text search of the history).
- **`skill`** (main) and **`skill_run`** (tool host) — `skill_save` (create, update or restore a
  personal skill and its files), `skill_delete` (personal skills, last version kept), `skill_get`,
  `skill_read_file`, `skill_run_script` (cwd `/work`, env propagated; output budget of `execute_shell`: a long
  output is saved whole under `/work/.tool-output/` and shown as its head and tail). **Hidden** category: skills are
  native, offered to every conversation, routine and subagent whatever the ticked categories; with MCP
  off, `skill_run_script` is refused; `skill_save` and `skill_delete` stay in the chat (denied to
  routines and subagents). `ask_user` (non-blocking question; **refused** to subagents) is a
  built-in core tool, outside this family.
- **`view_image`** (built-in core tool, `tools/builtin/view-image.ts`) — the model looks at an image
  itself: a sandbox file, a page capture by its `screenshot_url`, an image of the conversation by its
  id, or by default the latest one. A `.docx`, `.pptx`, `.xlsx` or `.pdf` file is shown as its pages
  side by side (`/api/sandbox/office/look`: drawn by the sandbox from the preview's PDF), with what is
  wrong on them: a page almost empty, a heading left alone, texts over one another or out of the page. Offered by the loop to **every** run (chat, subagent, routine) while
  MCP is on. The file comes through the tool host's `/api/sandbox/serve/`, is decoded, reduced to 1568
  pixels per side and shown as a frame of the run (never stored, the older ones elided). A model not
  known to see images gets a refusal that says so (`llm/vision.ts`: what its server declares, then
  its name).
- **`todo`** (main) — `todowrite`: session todo list, **hidden** category, always included while MCP
  is on, except for a subagent. An ephemeral `<todo_status>` is re-injected each turn while tasks are open.

## Approvals

A call can wait for the user's approval before it runs (`apps/core/src/loop/approvals.ts`). The
sandbox is the agent's own ground: what acts outside it asks, and what the account chose to watch. In
beta (`approvals`): off by default, each account turns it on in Settings › Approvals, unless the admin
withdraws it (`features.approvals: false`). Off, nothing asks.

**What asks**

- **Rule of a tool**: `_meta.policy.confirm`, `{"rule": "<rule>"}`, with an optional condition on its
  arguments (`"when": {"action": ["remove", "replace", "rewrite"]}`). Without it, an explicit
  `destructiveHint: true` of a third-party server asks under `mcp_destructive`, and so does an unknown
  rule; Elpis' own tools ask only through their policy.

  | Rule | Calls | Default |
  |---|---|---|
  | `network_lan` | the shell, the browser or Git joins an address that is not known to be on the internet | `ask` |
  | `network_internet` | the shell, the browser or Git joins an address of the internet | `allow` |
  | `git_push` | `git_submit`: push and pull request through the Git relay | `ask` |
  | `desktop_control` | `desktop_act`, `desktop_shell`, `desktop_launch`, `desktop_clipboard`, `desktop_focus`: the user's real computer | `ask` |
  | `browser_login` | `pw_login`: credentials typed on a site | `ask` |
  | `mcp_destructive` | a tool its third-party server marks destructive | `ask` |
  | `memory_skills` | `memory` remove, replace and rewrite; `skill_delete`; `skill_save` update and restore. All can be undone | `allow` |

- **Network** (`apps/core/src/loop/network-approvals.ts`): the network profile decides first, a
  destination it refuses is never asked ([sandbox.md](sandbox.md#network-approvals)). Three ways lead
  out of the sandbox: the shell (`execute_shell`, `shell_job`, `skill_run_script`), the browser
  (`pw_*`, [browser-tool.md](browser-tool.md)) and Git (`git_*`). A host the call gives outright asks
  before it starts, with its other reasons (`hostsNamed`): an address or a web address in a command,
  the page a browser tool opens, the repository to clone. Any other connection asks when it is made,
  and only the way out is known, not the call: the card (`call_id` `<call>#<n>`) answers for the
  running calls of that way whose text names the host, else for all of them, and shows them all when
  they are several (`args.commands`). `once` holds for those until the batch is over, a call that
  starts later asks again; while one that was refused runs, the host stays refused. A card outlives
  its call: the batch waits for the answer and, if it is yes, the next run of that call in the turn
  opens the connection, unless the program goes on in the background. The result of the call says
  what it was refused, or allowed too late (`network`).
- **Own rules**: `approval_custom_rules`, each `{kind, type | pattern, action}` (`ask` or `deny`; at most
  100; a stored one that does not read is skipped). `type` names a command type (`delete`,
  `git_history`, `network`, `packages`, `tests`), `command` a glob on the whole shell command or one of
  its segments, `path` a glob on the path arguments of the file, Git, Office and image tools and the
  path-like words of a command, `tool` a glob on the tool name. Types and globs come from
  `packages/contracts/src/approvals/command-types.ts`, shared with the interface: a guard against
  mistakes, not a security boundary. A command that only the
  shell can read (`eval`, a program named by a variable, a pipe into a shell, a quote left open) breaks
  any `type` or `command` rule under `deny`: the refusal asks for it written out.
- **Closed paths**: a `path` rule under `deny` that gives a whole path of `/work` (no `*`) holds for
  scripts too. The core tells each local call what the rules close (`_meta.closed`), and the tool host
  closes it in the sandbox before the tool runs, or does not run it (`rules_not_applied`); see
  [sandbox.md](sandbox.md#paths-closed-to-the-assistant). A command that names the path is refused;
  one whose wildcards only reach it runs (`du -sh *`), the system denies that path alone, unless it
  would delete it by its own name (`rm -rf *`). A result where permission was denied, or a search that
  passed over what it could not read (`skipped_unreadable`), then says which paths are closed
  (`closed_by_user`).
- **Sensitive files**: `approval_sensitive_paths` (default `APPROVAL_SENSITIVE_DEFAULTS`: `.env`,
  `.ssh/`, `*.pem`…; a trailing `/` is the folder and everything under it, a name without `/` the base
  name anywhere) and `approval_sensitive_mode` (default `ask`). Read from the same arguments
  (`FILE_PATHS`, `apps/core/src/loop/approvals.ts`), `git_query` (`target`), the files `pw_act` uploads,
  `save_stdout`, and the words of a command. Models without secrets (`.env.example`, `.sample`,
  `.template`, `.dist`) never ask.

**What decides**

- **Mode of a rule**: the account's choice (`tool_approvals`), else `tools.confirm` in `config.json`:
  `ask`, `allow` or `deny`.
- **Mode of the chat**: `meta_json.approval_mode` (`PUT /api/saved/chats/:chat_id/approval-mode`, or
  `approval_mode` in the body of `POST /api/saved/chats/new`), else the account's
  `approval_mode_default`, else `standard`. `standard` follows the rules; `auto` runs what would ask,
  except for a sensitive file; `step` (**Manual**) asks before every call that is not read-only.
  Read-only: `readOnlyHint: true`, and the core built-ins `view_image`, `ask_user`, `todowrite`,
  `task_status`, `task_wait` (`apps/core/src/tools/catalogue.ts`). Deny refuses in every mode.
- **Order** for one call: any Deny (rule, own rule, sensitive files); sensitive files; then, outside
  `auto`, the rule of the tool, the hosts its command names and the own rules; else, in `step` mode,
  the call itself. All the reasons of a call are on one card.

**The card**

- `approval_request` gives the `reasons`, the keys an approval is kept as:
  `<rule>[.<variant>]:<target>` (`git_push:<repo>`, `browser_login:<secret>`, `network_lan:<host>`
  whatever the port, `memory_skills:<skill>`, `memory_skills.replace:<store>`, else the name of the
  tool), `sensitive:<pattern>`, `type:<command type>`, `command:`, `path:` or `tool:<pattern>` of an own
  rule, `step:<tool>`. The interface writes the words (`approvalLabel`, `describeCard`). With them: the
  `ports`, the arguments of the call, the `scopes` it offers, its rank in the batch.
- `POST /api/chat/approval` answers `once`, `chat`, `account` or `deny`. `chat` keeps every reason in
  `meta_json.approval_grants`, `account` in the account's `approval_always`; both are listed with the
  chat and the settings, and `DELETE /api/chat/approval-grants?key=…&chat_id=…` revokes one (an empty
  `chat_id`: the account's). `account` is offered when every reason is a network, Git, MCP or memory
  one: the others open for good in Settings only. `once` is not offered for a connection of a
  program that may outlive its call (`shell_job`, `background`, `on_timeout="detach_and_wake"`).
- `deny` can carry a `comment`, the user's instruction: the model reads it in the result
  (`instruction`) and follows it.
- The decision is taken before the call takes its execution slot, and again once it has it, just
  before it starts. The calls of a batch that ask wait
  one at a time, without a delay, each against the mode, the rules and the approvals of that moment;
  the others run meanwhile. Each call tells its end as it comes (`tool_done`: `done`, `failed`, a
  command that ends with an error included, or `denied`), the results come together once the batch is
  over: the page puts the step that waits in front. The run journal brings the card back after a
  reload or a switch of chat; Stop or a server restart ends the turn and its card (`approval_result`
  with `expired` for a connection).
- **Refusals the model reads**: `denied_by_user`, `denied_by_settings` (Deny; an own rule or the
  sensitive files are named: "The user's rule `rm *` forbids this command."), `approval_required` (a
  card where nobody can answer: routines, subagents, wake turns). A subagent follows the mode and the
  approvals of its chat: in `step` mode it only reads.

## Adding a tool

- **Native family (TypeScript)**: the code goes in
  `apps/toolhost/src/mcp/<family>/`, on the toolbox in
  `packages/mcp-tools/src/boite.ts` (`ok` / `err` envelopes, cuts,
  input tolerance): the arguments, each with its description, in the family's
  `*-arguments-schema.ts`; the text, the hints and the result in its
  `<family>-tools.ts` (`publishedTool`); the handler plugged with `servedTool`
  (`packages/mcp-tools/src/published-tool.ts`). An
  account-bound family is plugged into the core
  (`apps/core/src/tools/mcp/en-processus.ts`).
- **Office family**: the work goes in the engine, `packages/office`, and the call in
  `CALLS` (`apps/toolhost/src/office/engine/calls.ts`); its published definition in
  `apps/toolhost/src/mcp/office/office.golden.json`; files and PDF export on the host
  side, `apps/toolhost/src/mcp/office/`.
- Optional: a `apps/core/systems/FRAGMENT_<X>.md` for the capability
  instruction, wired to its category in `apps/core/src/prompts/system.ts`.

**Behavior annotations.** Each tool declares the hints (`hints` in its
definition) that describe what it does — the MCP hints (`readOnlyHint`, `destructiveHint`,
`idempotentHint`, `openWorldHint`) land in the JSON schema and
let clients skip a confirmation, warn about a destructive tool,
or replay an idempotent failure:

| Set | Semantics |
|---|---|
| read-only | Pure read |
| idempotent | Mutating but idempotent (same arguments → same result) |
| mutating | Mutating, not idempotent |
| destructive | Destructive (deletion, force-push) — the UI flags it |
| open world | Touches an external network / service |

The user and chat identity are not arguments: the core sends them in the `_meta`
of each call to a local tool.

**Description convention** (it is the only thing the model sees): line 1
= one imperative sentence; then when to use it and when **not** to use it
(vs. sibling tools); then a concrete example; then the parameters with
their constraints and limits.
