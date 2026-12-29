# Known issues

> Known limitations and their workarounds.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Known issues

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
