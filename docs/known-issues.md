# Known issues

> Known limitations and their workarounds.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Known issues

### Approvals: a connection is tied to the account, not to a command

**Symptom**: a program left running in the background, or a command started by an external MCP client, is
refused on the local network without a card.
**Cause**: the network path knows the sandbox a connection comes from, not the program behind it. The
card goes to the chat whose command names the host, else to the last one that runs a command; when none
runs, nobody can answer
([Network approvals](sandbox.md#network-approvals)).
**Workaround**: allow the rule in Settings › Approvals. An answer for **This chat** holds for such a
program only while that chat is the last one that ran a command, and until Elpis restarts.

### Tool-call parser with GLM-4.x

**Symptom**: `parse error at line 1, column 34` in the engine logs, or
tool calls not extracted.
**Cause**: GLM emits its tool calls in proprietary XML
(`<tool_call>NAME<arg_key>K</arg_key><arg_value>V</arg_value></tool_call>`); older
llama.cpp versions parsed it as JSON.
**Fix**: update llama.cpp.
**Workaround**: `extractToolCalls()` fallback (`apps/core/src/loop/analyse-appels.ts`)
+ a second request without tools — works but doubles the calls.

### `id_slot` slot not exposed

Some builds do not propagate the slot identifier in the SSE chunks: the
`SLOT=N` log never appears. No functional impact.

### Router with `-np > 1`

Some quantizations do not support KV cache parallelization →
instability when several instances share the GPU. Reduce `max_instances`
to 1 for the model concerned, or change quantization.

### Per-process `/props` cache

The `Props cached for <model>: …` log appears once per process (main, admin): normal,
each process has its own cache.

### GLM template: upstream warning

`Template supports tool calls but does not natively describe tools.` — informational:
llama.cpp detects the tools logic but does not recognize the XML as "native".
Tool calls are parsed correctly with a recent version.

### browser-service: orphaned sessions

Chromium processes accumulate if the model forgets to stop its sessions.
Automatic reaper on the Node side (15 min TTL).

### Streaming: "shorter than Content-Length"

This message almost always masks an **exception thrown in the response
generator**. Look for the real error in `runTurn`
(`apps/core/src/turn/execution.ts`), not in the HTTP layer.

### Tool-call markup in the bubble

See [Prerequisites](configuration/prerequisites.md#prerequisites): missing `--jinja`. The backend cleans the markup
at display time (`stripToolCallMarkup`) — ⚠ the server consumes the **opening**
tags, the cleanup must account for that.

### Answer trapped in the thinking block

Some models leave their conclusion in the thinking phase.
`reconcileThinkingContent` promotes it to the answer — unless `finish_reason == length`
(promotion is then **inhibited**: the block is truncated, not finished).
