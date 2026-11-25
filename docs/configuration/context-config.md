# `context_config.json` — text injected into the LLM

Goal: **no text meant for the model should be a frozen Python
literal**. `packages/config/context_config.json` centralizes prefixes, headers,
separators, error catalog and budgets. Loaded once at boot.

Conventions:

```jsonc
"key": ""                    // empty → the caller keeps its fallback (historical behavior)
"key": {"file": "x.md"}      // content read at boot
"key": {"inline": "..."}     // inline text
"key": "text"                // direct text
// key missing               → caller's fallback
```

Sections: `budgets`, `tools.<name>.enabled` (per-tool kill switch),
`system_prompt`, `assembly`, `skills`, `memory`, `compression`, `context`,
`vision`, `result_formatting`, `model_profiles`, `errors` (overrides
`message`/`fix` per tool error code).

> ⚠️ `tool_gating.gated` (hiding categories by keywords) is **inert**:
> its only caller never passes `keywords_text`, because a tool set
> varying from message to message would invalidate the KV prefix cache. The function is
> tested but not wired; a warning is emitted at boot if the map is not
> empty. Only `tools.<name>.enabled` is wired.

# Resolution priority and hot reload

1. Environment variable (if set and **non-empty**)
2. Value in `config.json`
3. Default coded in `config.py`

Relative paths are resolved from `PROJECT_ROOT`.

**Three classes of settings**, not to be confused:

| Class | Mechanism | Examples |
|---|---|---|
| **Frozen at import** | Module-level constant of `config.py` | Subagent budgets, LLM timeouts, skill limits |
| **Re-read on every call** | Helper that reads the file | `feature_enabled()`, `https_enabled()`, `https_ports()`, `session_cookie_attrs()`, `max_recent_chats()`, `live_config_value()` |
| **Hot reload with mtime cache** | `reload_*_from_disk()` | `COMPRESSION_*`/`PRUNE_*`, `VISION_*`/`DESKTOP_*`, `MEMORY_*` |

> ⚠️ **Multi-worker trap.** Mutating a module-level constant from an admin
> endpoint changes the state only of the worker that received the POST. For any setting
> editable from the admin and read at runtime, use
> `live_config_value()` (source of truth = the file) or a
> `reload_*_from_disk()`.

[↑ Contents](../configuration.md)
