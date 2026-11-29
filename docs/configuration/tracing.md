# Tracing and multi-user debugging

Each LLM request gets a traced identifier `[LLM_REQ xxxxxxxx]`.

| Event | Format |
|---|---|
| Start (plain chat) | `[LLM_REQ a1b2c3d4] START user='alice' model='GLM-4.7' thinking=… msgs=12 prompt_chars=3421 …` |
| Start (tool call) | `[LLM_REQ a1b2c3d4] START_TOOLS user='alice' model='GLM-4.7' n_tools=15 msgs=12 prompt_chars=…` |
| Slot | `[LLM_REQ a1b2c3d4] SLOT=2 assigné (user='alice')` (if the server exposes `id_slot`) |
| End (plain chat) | `[LLM_REQ a1b2c3d4] END user='alice' content_chars=… thinking_chars=… in_tok=1849 out_tok=425 resumes=0` |
| End (tool call) | `[LLM_REQ a1b2c3d4] END_TOOLS user='alice' n_tool_calls=2 content_chars=… in_tok=… out_tok=… finish=tool_calls` |
| Failed attempt | `[LLM_REQ a1b2c3d4] attempt=1 failed: …` |
| Cancellation | `[LLM_REQ a1b2c3d4] CANCEL mid-stream → fermeture stream` |

`stream_options.include_usage: true` is added automatically to streaming
requests — without it, `in_tok`/`out_tok` stay at 0. (The log lines are printed in French as shown: `assigné`, `fermeture stream`.)

```bash
./elpis logs main -f | grep a1b2c3d4         # one request
./elpis logs main -f | grep "user='alice'"   # one user
```

**LLM traffic.** If `llm.debug.enabled` (default `true`), every app ↔ engine
exchange (request + response, thinking excluded) is logged in the
`llm_calls` table (bounded ring, capped payloads) and can be viewed through the
administration API (`GET /api/admin/llm-traffic`); the console has no dedicated
view.

**Live logs.** Admin console → Monitoring → Logs: last 300 entries (server
ring buffer) then an SSE stream. `GET /api/admin/logs/recent` + `GET /api/system-events`.

[↑ Contents](../configuration.md)
