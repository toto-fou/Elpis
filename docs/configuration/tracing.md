# Tracing and multi-user debugging

Each LLM request gets a traced identifier `[LLM_REQ xxxxxxxx]`.

| Event | Format |
|---|---|
| Start | `[LLM_REQ a1b2c3d4] START_TOOLS user=alice model=GLM-4.7 n_tools=15 msgs=12 prompt_chars=3421` (`(no tools)` instead of `n_tools` when there are none) |
| Slot | `[LLM_REQ a1b2c3d4] SLOT=2 assigned (user=alice)` (if the server exposes `id_slot`) |
| End | `[LLM_REQ a1b2c3d4] END_TOOLS user=alice n_tool_calls=2 content_chars=… finish=tool_calls prompt=1849 cache_read=1536 cache_write=0` (`cache_read=?` when the engine does not report its cache) |
| Failed attempt | `[LLM_REQ a1b2c3d4] tools_stream attempt 1 failed: …` |
| Cancellation | `[LLM_REQ a1b2c3d4] CANCEL mid-stream → stream closed` |

`stream_options.include_usage: true` is added automatically to streaming requests: the
`prompt` and cache figures of the end line come from that usage.

```bash
./elpis logs main -f | grep a1b2c3d4       # one request
./elpis logs main -f | grep "user=alice"   # one user
```

**LLM traffic.** If `llm.debug.enabled` (default `true`), every app ↔ engine
exchange (request + response, thinking excluded) is logged in the
`llm_calls` table (bounded ring, capped payloads) and can be viewed through the
administration API (`GET /api/admin/llm-traffic`); the console has no dedicated
view.

**Live logs.** Admin console → Activity › Technical log: last 300 entries (server
ring buffer) then an SSE stream. `GET /api/admin/logs/recent` + `GET /api/system-events`.

[↑ Contents](../configuration.md)
