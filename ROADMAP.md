# Roadmap

The major upcoming steps, with no dates. Each step has a priority level, from
4 (most urgent) to 0 (kept for later). Work moves forward batch by batch in pull
requests; what is released is in [CHANGELOG.md](CHANGELOG.md).

## Priority 4 — now

- **French and English everywhere**: the guides and their clips, the messages of
  the server, the command line and the installer.
- **Permissions**: what can be undone runs freely, what cannot asks for approval;
  modes and rules per conversation and per account.
- **Agent secrets and outgoing requests**: the agent never handles a secret
  managed by Elpis; a secret is lent to a conversation with the user's approval,
  and what leaves the sandbox follows rules per destination.
- **Debian package**: installation and upgrades through apt.

## Priority 3 — next

- **Every agent action reversible**: an automatic checkpoint at each turn, and a
  restore before any turn.
- **Prompt cache**: sub-agents launched together share their common prefix, and
  compaction reuses the cache of the conversation.

## Priority 2

- **Git view of the editor**, redesigned, with a window for branches and
  worktrees.
- **Memory of the chats**: the notes, recall and history that projects have, for
  every conversation.
- **Projects** (beta): the folder of a project brought back from its repository.
- **Documents**: a dedicated space where a document is shown with a chat beside
  it.
- **MCP**: the 2026-07-28 revision of the protocol.
- **OpenTelemetry** for traces and metrics (under study).

## Priority 1

- **Installer in TypeScript**, as a step toward other platforms.
- **Sandbox environment described by the repository**: a reproducible image, then
  `devcontainer.json`.
- **Second factor and SCIM provisioning for local accounts** (under study).
- **Smaller modules**: the largest files split.
- **Container-based deployment and other Linux distributions** (under study).

## Priority 0 — later

- Collaboration between users (shared project, handover).
- Costs and budgets per user.
- A live view of the browser, on demand.
