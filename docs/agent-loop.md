# Context harness and agent loop

> The context sent to the model, the loop that runs a turn, and the flow of one chat turn.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## The context harness

The `apps/core/src/context/` folder, with `llm/tokens.ts`, answers "how much does this
prompt weigh and what must it contain?" through a single code path. One responsibility per
module:

| Module | Responsibility |
|---|---|
| `llm/tokens.ts` | **The counting authority.** Exact first (`/tokenize` + `/apply-template` of the target's server, cached), then a **single** estimated fallback. Nobody else counts tokens |
| `budget.ts` | **All** ratios and floors (output reserve, compaction thirds, protected tail), read from `context_config.json › budgets` |
| `elagage.ts` | Ordered reduction: tool output pruning → vision pruning → hard budget |
| `assemblage.ts` | **Byte-stable** assembly of the system head (prefix cache invariant) |
| `compresseur.ts`, `porte-compaction.ts`, `etat-compression.ts`, `compression/` | Gate, serializer, summarizer and persisted state of compaction |

### The byte-stable system head

```mermaid
flowchart LR
    A["<b>Who, when</b><br/>base or persona<br/>date · model · language<br/>plan mode"] --> B["<b>What it knows</b><br/>memory<br/>skills index"]
    B --> C["<b>What it can use</b><br/># Active tools<br/>&lt;runtime_context&gt;"]
    C --> D["<b>How to work</b><br/>FRAGMENT_TOOLS<br/>CODE · WEB<br/>AUTOMATION · CHART<br/>OFFICE · MEMORY"]
    D --> ONE["merged into<br/>ONE <b>role:system</b>"]
```

What changes from one turn to the next never enters the head: the AX memory (known sites) and
the reminder of the to-do list are appended to the question.

Rules to follow without exception:

- **A single `role:system`.** Some Jinja templates return 400 on the second one.
  `foldOperationalBlock` (`context/assemblage.ts`) merges them;
  `coalesceSystemMessages` (`loop/chat-commun.ts`) coalesces at send time.
- **Fixed order** — a golden test checks that the system head is byte-identical
  across iterations. A variable order destroys the KV prefix cache.
- **Structural exception**: messages carrying a compression summary
  (`[COMPRESSED_SUMMARY_V1]`) are **never** merged into the base — a
  swallowed carrier made the whole base get lost at the next recompression.
- **Two tiers of fragments**: **action** categories (fs, shell, git,
  browser, desktop) pull in `FRAGMENT_TOOLS` + their capability fragment, and the first
  three also `<runtime_context>`; **content** categories (chart, office, memory) pull in
  their fragment alone, without `FRAGMENT_TOOLS`.
- The `<runtime_context>` is **truthful**: it carries the **actual** reach of the
  sandbox network, resolved at assembly time from the account's applied profile
  (`context/reseau.ts`: none; the allowed domains and ports, with only the
  number of address ranges and DNS resolvers, never an address range or
  resolver; or full access minus the ticked protections, with what its groups open
  all the same; on both, TCP over IPv4
  only for the shell, where every port looks open, and what the browser relay
  always refuses; the Git relay rule and the refusals it shares; no root in a
  hardened sandbox), not frozen prose and never the profile's name. Its lists
  are sorted: the text changes only with the profile or its settings. A literal `<runtime_context>`
  written in a persona **disables** the injection.

### The reduction pipeline

```mermaid
flowchart LR
    Start(["before each call<br/>to the model"]) --> C["<b>1. Compaction</b><br/>old turns → a summary<br/><i>if occupancy ≥ threshold</i>"]
    C --> P["<b>2. Pruning</b><br/>old tool outputs → a marker<br/><i>every 10 iterations</i>"]
    P --> H["<b>3. Hard budget</b><br/>oldest messages removed<br/><i>if it still does not fit</i>"]
    H --> Ok(["send"])
```

- **Threshold**: at the latest `usable = n_ctx − generation cap − buffer`; the account, or by
  default the instance, can set an earlier one, in percent or in tokens.
- Pruning runs every `PRUNE_EVERY_ITERS` iterations of a run (default 10) and at the end of
  the turn, without waiting for a full prompt: it clears outputs that can be found again, where
  the hard budget **discards** whole messages.
- On the **Claude API** a changed prefix is billed again and drops the signed
  thinking after it: pruning waits until the context reaches 80 % of the
  compaction threshold, and images are cleared beyond 16 instead of 5.
- **Storage stays complete**: the marker only affects what is sent. The
  `session_search` tool retrieves the content.
- `COMPACTIONS_PER_RUN_MAX` (default 8) — one would be fine for a short turn,
  absurd for 200 iterations.
- The summary is produced by the current model, a dedicated model
  (`external_model`), or a **dedicated endpoint** (`endpoint_url`) — the best
  setup: the main server keeps its slots free for
  conversations.

## The agent loop

`runChatMultiMcp` (`apps/core/src/loop/orchestrateur.ts`) chains LLM ↔
tools up to the iteration budget; it is the only chat function (a
turn without tools takes the same path). The **orchestrator** holds: prelude (vision, tool catalog,
assembly of the system head, todo reminder), loop and counters,
routing of each turn, budget checkpoint (`<harness_status>`, ephemeral
message at the tail). Even on cancellation, it purges the last screenshot
and records the usage consumed.

**Returned thinking.** Every assistant step keeps the reasoning that produced it
(`withStepReasoning`): in the working messages, in the recorded `tool_history` and, for the
final answer, in the message's `reasoning_content`. It goes back to the engine on every later
request, of this turn and of the next ones, under the field the engine reads
(`replayedReasoningField`: `reasoning` for vLLM, `reasoning_content` elsewhere); the chat
template decides what it keeps. Without it, templates show an empty thinking block before each
earlier step, and the model stops thinking after a few tool calls. The run's tool history drops
the oldest reasoning last, after old results and old arguments (`capRunToolHistory`).

**Budget milestone.** When the batch comes from the native channel, the milestone is
appended to the end of the batch's last tool result, separated by a blank line
(`jalonDansDernierResultat`), instead of being posted as a `user` message: a new `user`
in the middle of a tool turn makes Qwen3-style templates
(`last_query_index`) strip the thinking of the previous assistants, which broke
the cache prefix at every milestone. The line exists only in the working messages:
neither in the recorded `tool_history` nor in the displayed `tool_result`;
pruning and the summary read the result without it
(`sansJalonHarnais`), and a subagent resume stores it as sent.
A result that is not text, a batch without a result, or the text channel
keep the `user` message, as do llama.cpp, vLLM and SGLang without returned thinking.

The rest lives in modules of `apps/core/src/loop/`. None imports
the orchestrator: it imports them.

| Module (`apps/core/src/loop/`) | Role | Interface |
|---|---|---|
| `run.ts` | run state | `RunContext` (run constants), `RunRecord` (trace: events, tool history delta, reasoning, usage, current batch, context window, pruning marks, messages sent on the engine's last call), `LoopDeps` (injected dependencies) |
| `apps/core/src/tools/catalogue.ts` | turn tools | `collectMcpTools`: MCP and built-in tools in one `tools[]` payload, then filters (denials, checked categories, plan mode, memory); `ContexteParent` (request, send to engine, turn tools), read by `task` |
| `tour-llm.ts` | one LLM turn | `callLlm(…) → LLMTurn` (context measurement, compactions, recovery series) |
| `flux-llm.ts` | call transport | SSE stream → OpenAI-format response, fallbacks (no stream, then text parsing), resume of a cut stream, engine-side stop |
| `texte-direct.ts` | direct emission | `LiveText`: holdback window and markup gate |
| `reprise.ts`, `reprise-raisonnement.ts` | automatic resumes | `ResumeState` (`take`, `restore`, `resetChain`, `plan`) |
| `dispatch-outils.ts` | tool call execution | `openNativeRound`, `classifyTextReply`, `relaunchUnparsedCall`, `openTextRound`, `runToolBatch → BatchOutcome` (refusal outside the scope of a run with a frozen catalog, parent context passed to `task`), `ChannelSpec` (`NATIF`, `TEXTE`), `CycleGuard`, `TruncationGuard`, a single call (`executeSingleToolCall`) |
| `execution-outils.ts` | batch scheduling | `executeToolBatch`: serial for mutating tools, bounded parallel otherwise, model order preserved |
| `approvals.ts`, `network-approvals.ts` | approvals | `planApprovals`: per call, run, refuse, or wait for the user's answer (`answerApproval`); `NetworkGate`: the connections of its commands; see [Approvals](tools.md#approvals) |
| `sortie.ts` | run outputs | `finishOk`, `finishOnLimit`, `finishOnError` |
| `travail.ts` | run working messages | `travailCanonique`: replayable form of the current messages (`OptionsRun.exposerTravail`) |
| `contrat-resultat.ts` | tool failures | `resultIsError`, `resultIsToolFailure` |
| `@elpis/contracts` (`stream-events.gen.ts`) | NDJSON stream registry | `STREAM_EVENTS`, `LOOP_EVENTS`, `NOT_DISPLAYED` |

Calls written as text are parsed in `loop/analyse-appels.ts`
(`extractToolCalls`, `stripToolCallMarkup`). A reply is a call only when it
contains nothing else (`<tool_call>` or `<function=…>` tags, or bare JSON
outside a code block); JSON or tags inside prose stay text and are shown as
written. Two exceptions for the markup that ends the text: the reply of an
engine that reports no tool-call parser (SGLang), and the reasoning of an empty
reply. A reply cut by the length limit inside a call tag left open is sent back
for a compact retry, and nothing runs.

```mermaid
flowchart TB
    P["prelude<br/>vision · catalog · system head · todo reminder"] --> W{"effectiveIter &lt; budget<br/>and hardIter &lt; hard cap?"}
    W -- no --> L["finishOnLimit<br/>synthesis turn without tools"]
    W -- yes --> T["callLlm → LLMTurn"]
    T -- "retry" --> W
    T -- "retry_counted: hardIter + 1" --> W
    T -- "stop_empty" --> L
    T -- "echeance: partial kept, hardIter + 1" --> L
    T -- "fatal" --> E["finishOnError"]
    T -- "ok" --> K{"native tool_calls?"}
    K -- yes --> N["openNativeRound"]
    K -- no --> C["classifyTextReply"]
    C -- "calls read" --> X["openTextRound"]
    C -- "no call" --> R{"ResumeState.plan:<br/>resume?"}
    R -- "yes: hardIter + 1" --> W
    R -- no --> F["finishOk"]
    N --> B["runToolBatch(NATIF or TEXTE)<br/>→ BatchOutcome"]
    X --> B
    B -- "hardIter + 1<br/>effectiveIter + 1 if a call succeeded" --> W
```

Two detours are not on the diagram: a tool call cut by the
generation limit (`finish=length`) is not executed
(`TruncationGuard`, `hardIter + 1`); an attempt at a call that is unreadable or
lost in the reasoning is relaunched, a bounded number of times
(`relaunchUnparsedCall`, `hardIter + 1`).

**Main interfaces**

- **`callLlm` → `LLMTurn`.** Everything between the start of an iteration and the
  decoded response: compaction gate, intra-run pruning, budget fitting
  (`fitContext`), consumption of the pending resume, LLM slot,
  call, failure recovery, usage and gauge (`kv_cache`), decoding.
  The outcome is explicit, and `LLMTurn.messages` is ALWAYS the working list
  to pick up again (compaction and flattening reassign it):

  | Outcome | Case | What the loop does |
  |---|---|---|
  | `ok` | decoded response | native calls, calls written as text, resume or final answer |
  | `retry` | context exceeded then compacted, history refused then flattened, engine hiccup | relaunches the iteration without counting anything |
  | `retry_counted` | response without `choices` (bounded series) | `hardIter + 1`, then relaunch |
  | `stop_empty` | series of empty responses | exits through `finishOnLimit` with this cause |
  | `echeance` | stream cut at the run deadline (subagent, `LLAMA_TOOL_LOOP_MAX_S`) | text and thinking received are kept without a tool call, `hardIter + 1`, exit through `finishOnLimit` (`wallclock`) |
  | `fatal` | failure after recoveries (`error`, `errKind`) | `finishOnError` |

- **`runToolBatch` → `BatchOutcome`.** The core shared by both channels:
  cancellation, `tool_call` events, the user's approval of the calls that need it (`planApprovals`),
  batch execution (`executeToolBatch`, serial or parallel), post-processing in model order, anti-loop
  (`CycleGuard`). It completes the working list in place and reports whether at least
  one call succeeded and whether a persistent action loop was stopped.
- **`ChannelSpec`: `NATIF` and `TEXTE`.** What deliberately differs between
  the API's `tool_calls` and calls written in prose: vision
  (native only: the `pw_page inspect` capture asked through `_meta.vision`, deferred injection of
  the screenshot after the batch's last result, like the images `view_image` hands over through
  the call's `show`, pruning of old frames), the
  `result_formatting.fallback_wrapper` template (text only), the anti-loop
  instruction and the journal labels. Batch preparation also differs:
  `openNativeRound` (cleaned prose, invalid arguments not
  executed) and `openTextRound` (synthetic `tool_calls`, `legacy_*` identifiers
  made unique).
- **`ResumeState`.** Automatic resumes of a cut generation,
  reasoning or writing. `take` consumes the pending request just
  before the call, `restore` returns it if the call is relaunched (otherwise the part
  already written would be lost), `resetChain` resets the series as soon as a
  batch of calls is read, `plan` decides at the end of a turn without a tool call.
  A cut at a `max_tokens` the user set (Generation panel, account settings) is
  wanted: `plan` resumes nothing and the turn ends with Continue offered.
- **`finishOk`, `finishOnLimit`, `finishOnError`.** The three exits
  of a run. Each returns the text, events and metrics, deposits the
  tool history delta in the metrics and records the turn's usage,
  one row per turn, here and nowhere else. `finishOnLimit`
  writes the synthesis through a last call without tools, with an instruction
  specific to the actual cause of the stop.

**Counters held by the orchestrator.** They are integers of the loop,
never of a shared object: subroutines return a decision, the loop
applies it.

| Counter | Advances when | Role |
|---|---|---|
| `effectiveIter` | a batch has at least one successful call | compared to the budget (`LLAMA_MAX_TOOL_ITERATIONS`, or `sampling_override.max_tool_iterations`); displayed as "turn n/max" |
| `hardIter` | each executed batch, cut call, generation cut at the deadline, relaunch of an unreadable call, automatic resume, `retry_counted` outcome | hard cap `hardIterCap` (the larger of 2 × budget and budget + 10): stops a cascade of failures |
| `malformedRetry` | each relaunch of an unreadable or lost call | relaunch budget, rearmed by a productive iteration or a readable text call |

Voluntary stops (wall clock `LLAMA_TOOL_LOOP_MAX_S` or a subagent's deadline, at the start of an iteration or in the middle of a generation, calls cut
in a series — cause `ctx_saturated` or `gen_cap` —, action loop, empty
responses) exit the loop without touching `effectiveIter`: the displayed
counter stays true, and `finishOnLimit` receives the actual cause.

**Injected dependencies.** The stream function and the tool call metric
(`recordToolCallMetricSafe`) go through `LoopDeps`, set at startup
(`loop/branchements.ts`); the ports still open are in
`loop/ports.ts`.

## The flow of a chat turn

`POST /api/chat-saved-stream3` (`apps/core/src/chat/routes.ts`) only chains
steps. The turn itself lives in `apps/core/src/turn/`, which never imports
the routes; its invariants and the order of its events are written
in [apps/core/src/turn/README.md](../apps/core/src/turn/README.md).

```mermaid
sequenceDiagram
    participant C as Client
    participant H as stream route
    participant P as prepareTurn
    participant R as runTurn
    participant B as loop
    C->>H: POST /api/chat-saved-stream3
    H->>H: admission (409 compaction or generation in progress)
    H->>P: client payload
    P-->>H: TurnPlan, TurnResources, PersistBaseline
    H->>H: presence lock (+ rebase after a handover)
    H-->>C: NDJSON stream (runTurn)
    R->>R: claims the reserved lock
    R->>B: wait for the engine, then generation (background task + queue)
    B-->>R: events
    R->>R: optimistic save, then kv_cache and final
    R-->>C: NDJSON drained (first text at once, then tokens batched every 25 ms)
    Note over R: stream closed, run detached or closed
```

| Module (`apps/core/src/`) | Role |
|---|---|
| `chat/routes.ts` | the stream route, opening shared by the "Images" turn and the background task waker |
| `chat/routes-controle.ts` | "Answer now", Stop, subagent Stop, generation state, active runs, reattachment (`/run/events`) |
| `chat/routes-compression.ts` | manual compression and its state |
| `turn/ouverture.ts`, `turn/admission.ts` | admission; presence lock (`acquireGenPresence`, reservation until `runTurn`), manual compactions in flight |
| `turn/preparation.ts` | `prepareTurn` |
| `turn/execution.ts` | `runTurn` (NDJSON generator): engine wait, loop, title, save, `final`, detach |
| `turn/evenements.ts` | NDJSON pump (`drainCoalesced`), event filter after a Stop, model load tracking (`queue_status`) |
| `turn/persistance.ts` | turn or partial message (`messageAssistant`, `messagePartiel`), optimistic write, end-of-turn `meta_json` writes |
| `turn/historique.ts` | client ↔ database ↔ model history (`normalizeClientMessages`, `expandHistoryForLlm`), "Continue" (`splitForContinue`) |
| `turn/journal-run.ts`, `turn/suivi-run.ts` | journal of a run's events, readable to reattach, including after a restart |

**Main interfaces**

- **`prepareTurn`** returns `(TurnPlan, TurnResources, PersistBaseline)`. It
  resolves the target and the MCP servers on the server side, reads the chat, applies the
  account switches (tools, memory, subagents, compaction, plan
  mode), expands the history and computes the title. It can
  still refuse (400, 409): nothing has gone out to the client yet.
- **`TurnPlan`**: everything the preparation decided — identity, target and
  model, tools and denials, compaction and pruning marks, history, title.
- **`TurnResources`**: persistence function, indexing of the finished turn (absent without memory).
- **`PersistBaseline`**: basis of the optimistic save (`updated_at`,
  `messages`, `title`) and previous compression state. The route rebases it
  after a handover (Stop then regenerate).
- **`runTurn`**: claims the presence lock before any `await`, starts the
  generation, drains its queue to the client; when the stream closes, it detaches
  the run or closes it (`shouldDetachRun`, `cloturerRun`).

Invariants: one generation at a time per conversation; no instruction can
throw between taking the lock and opening the stream; MCP addresses
resolved on the server side; cancellation through the turn's AbortSignal, partial
saved; optimistic save, which precedes `kv_cache` and `final`.
The order of events is written in
[apps/core/src/turn/README.md](../apps/core/src/turn/README.md).
