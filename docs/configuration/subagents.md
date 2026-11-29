# Publication by subagents

`git_submit` (push the branch and open the pull request, both visible outside the
machine) is never offered to a subagent: the `pr` agent prepares the branch and the
commit, then returns the exact `git_submit` call, which the assistant runs itself in the chat,
where you see the call. **This rule covers only Elpis's `git_submit` tool.** An
account agent to which you attach a third-party MCP server (`mcp_server_ids` of an entry
of `custom_agents`) that can publish (the GitHub server: `create_pull_request`,
`push_files`, `merge_pull_request`…) publishes on its own, as the assistant itself would:
Elpis does not know what a third-party tool does, and the shell of an agent that has it pushes as
far as the sandbox network profile allows. Attach to an agent only the servers you
accept it using on its own, or disable their write tools in the MCP panel.

# Subagent thinking (`agents.thinking`)

A subagent (`task` tool) is the best place to think: its thinking
stays in its isolated context and only its report comes back. Admin console › Sandbox ›
Subagents sets the mode per agent type, and the Agents page does it per
account agent.

- **Mode**: `off` (no thinking), `on`, or `inherit` ("Same as the conversation" in
  the interface: that of the main agent's turn, the "Thinking" checkbox of the chat or routine). Shipped
  defaults: `implement` and `verify` `on`, `explore`, `web` and `pr` `off`,
  `custom` (account agents) `inherit`.
- **Priority**: the account's choice for an agent (`thinking` of an entry of
  `custom_agents`, personal agent or override of a built-in), otherwise the
  administrator's default for its type.
- **Effective = wanted mode AND an engine that honors it.** The mode is computed once,
  when the child is launched (resume by `task_id` included): it never changes
  between two iterations of the same child, since the head of the prompt depends on it. It
  never loads a model and, at the slightest failure, thinking is turned off. A
  child that does not think receives none of the main agent's `reasoning_effort`,
  `thinking_budget_tokens` or `preserve_reasoning`.
  `think_tokens` of the final `task_step` step and of the run counts its thinking tokens,
  and the chat card shows "thinking" only if they are measured
  (> 0).
- **`thinking_budget_tokens`**: thinking budget of a child that thinks
  (512 to 131072, default `llama.thinking_budget_tokens` of the engine, 8192). Set
  in the child's sampling (`thinking_budget_tokens`), unless the main
  agent already imposes a lower one.

| | llama.cpp | vLLM | SGLang | generic, cloud |
|---|---|---|---|---|
| Switch | the template's `enable_thinking`, if the model's template declares thinking (`/props`) | `enable_thinking` always accepted (no effect on a model that does not reason) | same as vLLM | none: the child does not think |
| Budget | Elpis asks the engine to close the reasoning at this threshold | not applied (Elpis cannot close it) | not applied | — |
| Reasoning kept | no (thinking from tool turns is not sent back to the engine) | no | the chat's (off by default), effective if a `--reasoning-parser` is active | — |

"Reasoning kept" is never imposed on a subagent: it keeps the sampling
of the chat that launches it, where the option is off by default.
Turned on in the chat (SGLang), the thinking of each of the child's tool calls
goes back to the engine: its prefix grows from one turn to the next and RadixAttention
reuses it, but its window fills up that much faster. This thinking
is not recorded in the chat history, but the child's resume
record keeps it (`reasoning_content` of its assistant messages):
a resume by `task_id` sends the engine the same prefix. The description of the
`task` tool says nothing about the mode: it is part of the main agent's head
and does not change with these settings.
