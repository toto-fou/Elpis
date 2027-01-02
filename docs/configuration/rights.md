# Rights

Who may do what is one table: Admin console › Users › Groups and rights. Each right has a value for
**all accounts**; a group, or one account, may have its own.

An account gets, for each right, its own rule, else the most open of those of its groups, else the
value for all accounts. An administrator has every right: it chooses its sandbox network unless a
rule of its own imposes a profile, and its disk follows the rules like the others.

| Right | Values | New installation | Value for all accounts |
|---|---|---|---|
| `engines` | inference servers: `builtin`, `conn:<id>` | `*` | database |
| `manage_models` | load and unload the models | allowed | database |
| `model_choice` | choose the server and the model of the chat and of the routines; refused, they take the model set in the console, and a routine saved before keeps its own | allowed | database |
| `network` | network profile imposed on the sandbox; empty: the account chooses | empty | database |
| `images` | images and video | allowed | `image.groups`: `[]` allowed, `[0]` refused |
| `routines` | routines | allowed | `routines.groups`: `[]` allowed, `[0]` refused |
| `disk` | megabytes the sandbox may hold, `0`: no limit | 5120 | `app.sandbox_quota_mb` |
| `machines` | desktop machines the assistant drives, by name | `*` | `access` of each machine of `desktop.targets`: `all` or `list` |
| `own_keys` | cloud providers an account may add with its own key | none | `llm.allowed_provider_types` |
| `office` | Office preview of the editor | allowed | `features.office_preview` |

In a list, `*` stands for all of them, those added later included. What an account reaches is set by
`engines`; `model_choice` only takes the choice away from the screens.

- **Storage.** The rules are the rows of `access_rules`: `holder` (`everyone`, `group:<id>`,
  `user:<id>`) and `rules` (JSON). What config.json keeps for all accounts is in the last column.
- **Names in config.json.** Group ids in `image.groups` and `routines.groups`, and account names in
  the `allowed_users` of a machine, count as rules of these groups and accounts. The next change of
  that right in the console writes them as rows and takes them out of the file.
- **When it applies.** At the next request: every process reads the rules again as soon as one
  changes, or a group or a role (`apps/core/src/accounts/rights.ts`). A running sandbox is kept
  and gets its new network profile at once, within 15 seconds after a change of group.
- **What does not read.** A stored rule that does not read is closed, with a warning in the journal;
  when the rules cannot be read at all, the request answers 503, to be sent again.
- **A network profile that was deleted.** A rule that still names it leaves its accounts without
  network or Git repositories, until the rule names another one. The table shows it as deleted.
- **API.** `GET /api/admin/rights` gives the rules and what each right can be given;
  `PATCH /api/admin/rights` changes some, by holder (`null`: inherited again). Each change is one
  `admin.rights.update` line of the [security journal](../audit-events.md).
