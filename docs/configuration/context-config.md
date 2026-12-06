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
3. Default coded in `packages/config/src/config-file-schema.ts`

Relative paths are resolved from `PROJECT_ROOT`.

**Three classes of settings**, not to be confused:

| Class | Mechanism | Examples |
|---|---|---|
| **Frozen at boot** | Constant computed by `packages/config/src/reglages.ts` | Subagent budgets, LLM timeouts, skill limits |
| **Re-read on every call** | Helper that reads the file (`packages/config/src/vivant.ts`) | `featureEnabled()`, `httpsEnabled()`, `httpsPorts()`, `sessionCookieAttrs()`, `maxRecentChats()`, `configFile()` |
| **Hot reload with mtime cache** | `reload*ConfigFromDisk()` | `COMPRESSION_*`/`PRUNE_*`, `VISION_*`/`DESKTOP_*`, `MEMORY_*` |

> ⚠️ **Several processes.** main and admin are two processes: a constant
> frozen at boot changes only in the process that restarted. For any setting
> editable from the admin and read at runtime, use `configFile()` (typed view, source
> of truth = the file) or a `reload*ConfigFromDisk()`.

[↑ Contents](../configuration.md)
