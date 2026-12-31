# Administration

## The administration console
<!-- help: admin -->

The console sets up the application for everyone. **Help**, at the bottom of its sidebar, opens this guide at the chapter of the page on screen.

[Find a setting from the console search](media/help/en/admin-search.webm)

### Who sees what

| Role | In the console |
|---|---|
| **User** | Nothing: neither the icon nor the console |
| **Moderator** | **Overview** and **Monitoring** (**Metrics**, **Activity**, technical logs), read-only |
| **Administrator** | Everything, including the security log |

An administrator can also run commands on the server through some settings: give this role to as few people as possible.

### Opening the console

1. In the chat, click the shield icon **Administration**, at the bottom of the sidebar. The session is shared: you are already signed in.
2. The console opens on **Overview**. Choose a page in the sidebar: there are six groups.
3. **Back to chat**, at the bottom of the sidebar, takes you back to the chat.

If you administer more than you chat, turn on **Open the console on sign-in** in the account menu of the console.

### Changing a setting

[Change a console setting, then save it from the bottom bar](media/help/en/admin-save.webm)

1. Change one or more values. A bar counts them at the bottom of the page.
2. **View** lists each change, old and new value, and lets you go back on a single one.
3. Click **Save**, or press `Ctrl+S`. The message **Changes saved** confirms.

- Nothing is written until you save. Leaving the page with changes in progress asks whether to stay, discard or save.
- If another administrator changed the same value in the meantime, the console says so. **Take the server's value** keeps theirs, **Overwrite** keeps yours.
- Most settings apply at once. The others show the banner **Restart required** on every page, with **Details** and **Restart**. Answers being written finish before the restart.
- Some blocks act immediately, without the bottom bar: containers, tool hosts, revocations, backups.

### Finding a page or a setting

| Key | Effect |
|---|---|
| `Ctrl+K` | Search for a page, a setting or an action |
| `↑` `↓`, `Enter` | Choose a result, open it |
| `Ctrl+S` | Save the changes on the screen |

The search also starts actions: **Download a backup**, **Create an account**, **Test all connections**, **Restart the server**, **Revoke all sessions**.

### The pages at a glance

| Group | Pages |
|---|---|
| **Overview** | What to review, state of the services, last 24 hours |
| **Monitoring** | **Metrics**, **Activity**, **Logs** |
| **Models & services** | **Inference**, **Compaction**, **Prompts**, **Vision & machines**, **Voice**, **Images**, **MCP tools**, **Secrets**, **Subagents**, **Routines** |
| **Users & access** | **Accounts**, **Groups**, **Default rights**, **Passwords & sessions**, **OpenID Connect SSO**, **HTTPS access** |
| **Sandbox** | **Limits & policy**, **Network**, **Tool hosts**, **Containers** |
| **System** | **Instance**, **Appearance**, **Data**, **Logging**, **Maintenance** |

## Setting up a new installation
<!-- help: admin-setup -->

Do these steps in order before you open the application to other people. The **Setup** block of the **Overview** ticks some of them as you go.

1. **Change the temporary administrator password**, if the installation gave you one.
2. **Turn on HTTPS**: **Users & access** › **HTTPS access**. Without it, passwords and cookies travel unencrypted. See [Turning on HTTPS](#turning-on-https).
3. **Connect an engine**: **Models & services** › **Inference**, then **Test the connection**. See [Connecting models](#connecting-models).
4. **Set the password rule**: **Users & access** › **Passwords & sessions**. By default, there is none.
5. **Choose the network of the sandboxes**: **Sandbox** › **Network**. By default, a sandbox has no network. See [Setting up the sandboxes](#setting-up-the-sandboxes).
6. **Create the groups, then the accounts**: **Users & access**. See [Managing accounts and groups](#managing-accounts-and-groups).
7. **Schedule a remote backup**: **System** › **Data**. See [Backing up and restoring](#backing-up-and-restoring).
8. **Name the instance** and choose its language: **System** › **Instance**.
9. On the server, run `./elpis doctor`: it checks the whole installation and says what is missing.

### Before you open it to the team

- Sign in with an ordinary account, in a private window, and send a message: you see what the others will see.
- Check that a second administrator exists, with a local password: you will not be locked out if yours is lost.
- Keep a copy, off the server, of `config.json`, `.env`, `mcp.json` and the key of the secrets vault: backups do not contain them.

## Managing accounts and groups
<!-- help: admin-accounts -->

An account belongs to one person. A group gives the same access to several accounts at once: set the rights on groups and keep the settings of an account for exceptions.

### Creating an account

[Create an account in the console: username and temporary password](media/help/en/admin-accounts.webm)

1. Open **Users & access** › **Accounts**, then click **Create an account**.
2. Enter the **Username** and a **Temporary password**, then choose the **Role**.
3. Click **Create** and pass the password on to the person. They have to change it the first time they sign in.

### Creating a group

[Create a group and choose the servers of its members](media/help/en/admin-groups.webm)

1. Open **Users & access** › **Groups**, then click **New group**.
2. Enter its **Name**.
3. Under **Member access**, set the **Servers** its members can use and whether they can load and unload **Models**.
4. Tick the **Members**, then click **Create**.

Groups also decide who uses images and routines, and can be filled by your organization's sign-in service.

### Which rule wins

For servers and models, the application reads the rules in this order:

1. **The account's own rule**, when it has one.
2. **Its groups**, added together. For models, a single group set to **Yes** is enough.
3. **No rule anywhere: everything is open.**

An administrator always has access to everything. In the settings of an account, **Result** shows each server, open or not, and what opens it.

> To close a server to part of the team, give every group a list of servers. An account in no group, without a rule of its own, still has access to everything: the **No group** filter shows them.

### Changing an account

**Edit**, on its row, opens its settings:

| Part | What you set |
|---|---|
| **Account** | Role, groups, and whether the account is active |
| **Inference** | Allowed servers, right to load and unload models |
| **Sandbox and machines** | Disk quota in MB (0 = unlimited; 5,120 MB unless changed), network profile, computers the assistant can control, tokens |

### Password, departure, deletion

| You want to… | Do this | What happens |
|---|---|---|
| Give a new password | The key on the row | The person changes it at their next sign-in |
| Block an account | **Edit** › **Disable** | Sessions closed, tokens revoked, routines blocked. **The data is kept**, and you can enable it again |
| Cut its external tools only | **Edit** › **Revoke all** | Tokens and authorized applications stop working; the person can still sign in |
| Delete an account | The trash can on the row | **Its chats are deleted for good.** The console then asks what to do with the sandbox |

When someone leaves, disable the account first. Delete it only once nobody needs its content any more.

If you keep the sandbox of a deleted account, its files stay on the server, in a renamed folder that the console does not show. A new account with the same name never inherits it.

An account from your organization's sign-in service is created again at the person's next sign-in if you only delete it: to forbid access, disable it.

The application refuses to delete, disable or demote the last administrator with a local password.

### Several accounts at once

Tick them in the list: you can add them to a group or delete them together. **Admins** and **No group** filter the list; the search field takes a name or a group.

## Deciding who can use what
<!-- help: admin-rights -->

Each limit has its own page. This table says where to go.

| To limit… | Go to | By default |
|---|---|---|
| The inference servers | **Groups** or **Accounts** | All open |
| Loading and unloading models | **Groups** or **Accounts** | Allowed |
| External providers with a personal key | **Default rights** › **Allowed providers** | **None** |
| The choice of model in the chat | **Default rights** › **Model selector** | **Shown** |
| Preview of Word, PowerPoint and Excel files | **Default rights** › **Office preview** | On |
| Images and the Studio | **Images** › **Access** | Off until an engine is set |
| Voice | **Voice** | Off |
| Routines | **Routines** › **Allowed groups** | All accounts |
| Subagents | **Subagents** | See [Limiting subagents and routines](#limiting-subagents-and-routines) |
| The network of the sandbox | **Network**, enforced from **Accounts** | No network, at the account's choice |
| Root rights in the sandbox | **Limits & policy** › **Advanced** | Allowed |
| Controlling a computer | **Vision & machines**, then **Accounts** | Administrators only, or everyone, for each machine |
| Tools from another application | **MCP tools** › **Tool tokens** | Allowed |
| The choice of skin | **Appearance** › **Enforce the default skin** | Each account chooses |
| Skins created by accounts | **Appearance** › **Allow personal skins** | Allowed, 10 per account |

### External providers

A model from an external provider receives the messages, the files read and the results of tools. That is why no provider is open to ordinary accounts until you tick it in **Allowed providers**.

Closing a provider later does not erase the connections that people had added: they stay in their settings, marked as closed, and no longer work. The connectors that you share in **Inference** do not depend on this list.

## Passwords and sessions
<!-- help: admin-sessions -->

Everything is in **Users & access** › **Passwords & sessions**.

### The password rule

Set a **Minimum length** and tick the **Required characters**. The rule applies when a password is created or changed: existing passwords keep working. To apply it to everyone, reset the passwords.

### Session length

| Setting | Effect | By default |
|---|---|---|
| **Sign-in duration** | Beyond it, the person signs in again | 24 hours |
| **Sign out when idle** | Signs out after a period without activity; 0 = never | Never |
| **Encrypted cookie** | The browser only sends the cookie over HTTPS | Follows HTTPS access |

Both durations apply as soon as they are saved.

### Signing everyone out

**Revoke all sessions** signs out everyone except you, at once. **It also revokes all the personal tokens and authorized applications, yours included**: connected tools will have to be authorized again. Use it after an incident or a doubt about a stolen session.

For one person, disable their account or reset their password from **Accounts**.

## Signing in with your organization's accounts
<!-- help: admin-sso -->

With **OpenID Connect SSO**, people sign in with the account they already have in your organization. The application never sees their password. It speaks OpenID Connect: a directory is connected through a service that offers this protocol.

### What you need

- The https address people type to reach the application, entered in **Base URL**.
- HTTPS turned on.
- **An administrator with a local password**, kept as a way back in. Do not link your own administrator account.
- At the provider: a confidential client, and a group that contains the people allowed to sign in.

### Adding a provider

1. Under **Authentication sources**, click **Add**.
2. **Provider**: enter its **Name**, shown on the sign-in button, and its **Issuer**, exactly as the provider announces it. **Check** tests the address, the certificate and the keys.
3. **Client**: copy the two addresses shown to the provider, then enter the **Client ID** and the **Client secret**.
4. **Access**: enter at least one value in **Required groups**. Only its members can sign in.
5. **Activation**: run the **Test** with a real account. It creates nothing and shows what was received and which rights would be given. Then tick **Enabled**.
6. Check in a private window, as an ordinary person would.

To change an active source, untick **Enabled** first: this closes the sessions of its accounts.

### People who already have an account

A local account with the same name is not taken over automatically. In **Accounts to link**, choose the source and the local account, enter the identifier sent by the provider, then click **Link**. At their first sign-in, the person enters their old password once, unless you ticked **No old password** after checking their identity yourself.

### Roles, groups and second factor

- **Synchronized roles** and **Synchronized groups** follow the provider's groups, at each sign-in. Without them, a new account is an ordinary user.
- The application has no second factor of its own: it can require that the provider proves one, under **2FA**. This is mandatory to give the administrator role through a group.

### When someone leaves

Remove them from the required group at the provider and disable their account here to cut everything at once. Otherwise, their tokens and routines only stop once the **Recheck (days)** delay is over (14 days by default).

### Reserving the local password for administrators

Once everything works, **Local password** can be set to **Admins only**. The tokens and routines of the other local accounts are then suspended until you go back to **All**.

> **If nobody can sign in any more**, run `./elpis auth off` on the server: it turns off every provider and reopens the local password to everyone.

## Connecting models
<!-- help: admin-models -->

The page **Models & services** › **Inference** holds the main engine and the connectors shared with everyone.

### The main engine

1. Under **Engine to configure**, keep **Local engine (built in)**.
2. Choose the **Type**. The application relies on it to know what the engine can do: it does not guess.
3. Enter the **Address** and, if the server announces several, the **Model**.
4. If the server requires a key, enter it in **Advanced** › **API key**.
5. Save, restart if asked, then click **Test the connection**.

| Type | Choose it for |
|---|---|
| llama.cpp | Loading and unloading models from the chat |
| vLLM, SGLang | Many simultaneous users; the model is chosen when the server starts |
| OpenAI-compatible | Any other server; no metrics, estimated token counts |

**Capabilities** shows what the engine answers (context, tools, thinking, metrics) and the launch option to add when something is missing. This is the first place to look when a model ignores the tools or shows its thinking in the answer.

### Shared connectors

**Add** declares another server or an external provider, with its key and its default model. It then appears in everyone's model list, within the servers allowed to each account. **Context** stays empty in most cases: it is read from the server.

> A connector to an external provider sends it the messages of everyone who chooses it, on your key and at your expense. Restrict it to a group if necessary.

### Sharing the engine fairly

**Requests per account** limits the requests that one account sends at the same time, chats, subagents and routines combined. The others wait their turn. 0, the default, sets no limit: give a value if one person can fill the engine.

### Compaction of long chats

**Compaction** decides whether accounts can have their long chats summarized automatically, from which threshold, and how many times per chat. Each account can ask for an earlier threshold. The `/compact` command works in every case. A separate, smaller model can write the summaries.

### System prompts

**Prompts** holds the instructions given to the model: assistant identity, compaction, memory, vision. A change applies at the next call, without a restart. A prompt you edit is marked “modified” and no longer follows the updates of the application; **Shipped text** returns to the original.

Change them sparingly: a sentence added here goes with every message of every account.

## Voice, images and video
<!-- help: admin-media -->

These services run elsewhere, often on another machine. The application only calls them, at the address you give.

### Voice

1. Install the services. Their scripts are in `deploy/voice/`, on the server.
2. In **Voice**, enter the address of the **Recognition** service, of the **Synthesis** service, or of both.
3. Under **Check**, test the values before you save them.
4. Turn on **Voice settings** and save. Each person then turns on dictation or reading aloud in their own settings.

- The browser only gives access to the microphone over HTTPS.
- **Vocabulary**: enter your proper names, business terms and acronyms. It is the most effective setting against recognition errors.
- An empty address turns off that half of the service only.

### Images

1. In **Images**, tab **Connection**, choose the **Engine** and enter its address, and its key if it requires one.
2. Test, then turn on the image settings and save.
3. **Limits** sets the maximum size, the number of images per request and how many images are kept per account (50 by default). **The oldest are deleted.**
4. **Access** chooses the allowed groups. With no group ticked, all accounts have access.

The saved key is tied to the address: if the engine changes machine, enter it again.

### Video

The **Video** block, on the same page, offers videos in the Studio to the accounts that have images. Computing time grows quickly with duration and size: start with short values.

## MCP tools, computers and secrets
<!-- help: admin-tools -->

### Tools for other applications

In **MCP tools**, **External tool tokens** lets each account create tokens in its settings, to use its tools from a code editor or a script. You set:

- the **Allowed families** (files, terminal, Git, browser…): removing one takes effect at once, even for existing tokens;
- their **Maximum duration** (90 days by default) and the number of **Tokens per account** (20 by default).

**OAuth authorization of MCP clients** lets an application ask the person for access, without copying a token. **Registered clients** lists the applications already known; deleting one withdraws all its authorizations.

Turning off **Tool tokens** stops all these accesses at once.

### Servers shared with everyone

The tools shipped with the application are listed in **Default tools**. To publish another MCP server to everyone, open the MCP panel in the chat: an administrator can share the server they add there. An ordinary account can only add a server whose address is not internal.

### Controlling a computer

1. Install the control agent on the target machine: **Vision & machines** › **Install the agent on a target machine** gives the command. At the end, it shows a token.
2. Under **Control agents**, click **Add**, then enter a name, the system, the address and the token.
3. Choose who can use it: **Administrators only** or **Any signed-in account**. You can also open it account by account, from **Accounts**.

> Whoever has access to a machine can do everything its open session can do. Use a dedicated machine, on a trusted network, with an account that has few rights.

### Memory of visited sites

On the same page, **AX memory** lists the sites whose layout the assistant has learned. **Mark stale** makes it learn a site again after a redesign. You can also delete the sign-ins saved for a site.

### Instance secrets

**Secrets** groups the keys of the shared connectors, shared MCP servers and the image engine. A value can be replaced, never read again. The mention “key to re-enter” means that the key is no longer readable: enter it again.

They are encrypted with a key kept on the server, outside the backups. `sudo ./elpis vault setup` creates it, `./elpis vault status` checks it. **Copy it to a safe place, away from the backups**: without it, every secret has to be entered again.

## Setting up the sandboxes
<!-- help: admin-sandbox -->

Each account works in its own container, isolated from the others. These pages set what it can consume and reach.

### Resources

In **Limits & policy**:

| Setting | By default | Applies |
|---|---|---|
| **Memory** | 2,048 MB | At the next start of the container |
| **CPU** | 100, one full core | At the next start |
| **Processes** | 512 | At the next start |
| **Command duration** | 600 seconds | From the next command |
| **Idle shutdown** | 24 hours | **Recycle inactive** uses it |

These limits are **per container**: multiply the memory by the number of people active at the same time before raising it.

**Disk space** warns the model at 85% and refuses writes at 97%, on the account's quota or on the disk. Deletions stay possible.

### Choosing the network

[Create a network profile limited to a few addresses](media/help/en/admin-network.webm)

A network profile says what a sandbox can reach. Each person chooses one in their settings or with `/sandbox`, unless you enforce one from **Accounts**.

| Mode | What gets out |
|---|---|
| **Block everything** | Nothing |
| **Allow list** | Only the addresses, domains and ports listed |
| **Allow everything** | Internet, except the boxes ticked under **Also refuse** |

1. In **Network**, click **New profile** and give it a name and a description: people read them when they choose.
2. Choose the mode. For a list, add each domain and subdomain, or the addresses, then the ports, for example 443.
3. Look at **What the sandboxes see**, below: it shows, for each destination, whether it is allowed or refused, and why.
4. Save. The profile applies within 15 seconds to the sandboxes in use, programs already running included, without restarting them. The connections it no longer allows are cut.

- **An open profile without a protection also reaches your local network, the host machine and, in a cloud, its metadata.** Tick **Local network**, **Host machine** and **Cloud metadata** unless you need them. **Local network** alone also refuses the last two.
- In an allowed list, only their exact address opens the host machine and cloud metadata: a site or an IP network that leads to them does not.
- An account whose profile was deleted has neither network nor Git repositories until it gets another one.
- Whatever the profile, commands open TCP connections over IPv4 only: `ping` and UDP do not work. A sandbox has at most 256 connections open at a time, and 6,000 connections and names per minute.
- The `isolated` profile is the fallback: it cannot be deleted.

### Git repositories

The assistant's Git tools go through a relay on the server, not through the sandbox network. **Git relay** therefore has its own rule: **All** by default, **Chosen servers**, or **Git accounts** to keep only the repositories covered by each person's Git accounts. A Git server installed on the Elpis machine goes in **Chosen servers**.

For nothing to leave the sandbox, choose **Block everything** and **Chosen servers** without listing any. Remote MCP servers and controlled computers are called by the application, outside the sandbox: they follow their own settings.

### What the model knows

The network level, the allowed domains and ports and the chosen Git servers are given to the model at each turn. With an external provider, this text therefore leaves with the chat.

### Root rights

**Sudo**, in the **Advanced** part of **Limits & policy**, allows `sudo` in the sandbox to install system packages, whatever the network profile. Refused, it hardens the container.

### Background tasks

The same page limits the commands that continue after the answer: 3 per chat, 5 per account and 24 hours at most by default. **Wake-ups per hour** prevents a chat from restarting endlessly.

### Containers in use

**Containers** shows the active containers. **Stop** interrupts what is running in one; **Destroy** deletes the container, not the files in `/work`. After an update or a change of **Sudo**, **Recreate now**, in **Limits & policy**, applies the new settings to the containers already started.

**Tool hosts** only matters if you spread the sandboxes over several servers: you see where each account is and can move it. **Migrate** copies the files, **Assign** does not.

## Limiting subagents and routines
<!-- help: admin-automation -->

Subagents and routines call the model without anyone writing a message. Limit them if your engine is shared.

### Subagents

In **Subagents**:

- **Launches per turn** (12 by default) and **Agent tokens per turn** (0 = no cap) limit what one message can trigger.
- **Read-only**: a ticked type changes no file. **Enforce** prevents the account from lifting it.
- **Thinking** and **Thinking budget** set how much each type thinks: more quality, but slower.
- **Background agent timeout**: beyond it, the agent stops and hands back its report.
- **Account web session**: allowed, an account can lend an agent its signed-in web sessions. Forbid it if your people have access to sensitive sites.

### Routines

In **Routines**:

- **Allowed groups** chooses who can create and run routines.
- **Slots per account** (5 by default) is the number of simultaneous runs of one account. Beyond it, a run waits up to **Maximum wait** (15 minutes by default), then is skipped.
- **Public webhooks**: turned off, no routine can be started by an outside call.
- **Tools denied** withdraws categories of tools: a routine runs without anyone to watch it.
- **All routines** shows the routines of every account, with their last run, and lets you turn one off.

## Identity and appearance
<!-- help: admin-identity -->

### Name, logo and language

In **System** › **Instance**:

- **Identity**: the **Name** and **Logo** replace those of the application and of the assistant, for everyone.
- **Language**: the **Default language** is that of the sign-in page and of accounts that have not chosen one. Everyone chooses theirs in their settings.
- **Welcome screen**: image or pictogram shown before the first message, and the mascots offered.
- **Sign-in page**: title, subtitle, logo and colors, those of the default skin unless you turn off **Skin colors**; a browser that has already opened the application keeps the last skin used there, unless you enforce the default one. This is the only page visible without an account: write nothing internal there.
- **Recent chats**: beyond this number of chats per account, the oldest are archived (100 by default).

### Skins

In **Appearance**, **Active** offers a skin to accounts and **Set** chooses the one of accounts that have not chosen any.

- **Enforce the default skin** gives it to everyone. Accounts keep only the light or dark mode; the skin each one had chosen comes back when you turn this off.
- **Olivia**, the default skin of a new instance, shows its own name, logo and animated mascot: the logo replaces your images in the side panel, the conversations, the new chat and the sign-in page.
- **Create** starts from an existing skin, with a live preview.
- **Import** adds a package, turned off until you have looked at it.
- If you delete a skin, the accounts that use it go back to the default one.

## Turning on HTTPS
<!-- help: admin-https -->

HTTPS encrypts what travels between the browsers and the server. It is also required for the microphone, for browser notifications and for your organization's sign-in service.

1. On the server, install the front end: `sudo deploy/caddy/install_caddy.sh`. If your organization provides a certificate, add `--cert` and `--key`, followed by the two files.
2. In **Users & access** › **HTTPS access**, check that **Caddy front end** is detected.
3. Click **Enable HTTPS** and confirm. The application restarts and takes you to the new address.
4. Give the new address to the team: the old one no longer answers.

- Without a certificate from your organization, the server creates its own authority. Browsers warn until it is installed on the workstations; the server offers it at `http://<server>/ca.crt`.
- The console checks that the front end answers before it cuts direct access: you cannot lock yourself out with this button.
- **Back to HTTP** does the reverse. Everyone has to sign in again.
- Without HTTPS, **Listening** chooses between the server only and the whole local network, **in clear text**.

## Backing up and restoring
<!-- help: admin-backup -->

Everything is in **System** › **Data**.

### What a backup contains

| Scope | Content |
|---|---|
| **Full** | Database, memory, sandboxes, generated images, skins, skills, security log |
| **Database** | Accounts, chats, settings of accounts, memory, encrypted secrets |
| **Sandboxes** | The files of each account |

**Not included, to be copied separately**: `config.json`, `.env`, `mcp.json` and the key of the secrets vault. The editor's file history is not included either.

An archive holds everyone's content: keep it as carefully as the server itself.

### Downloading a backup

Under **Backup**, choose the scope, then download. The window shows the progress; you can cancel. On the server, `./elpis backup` does the same and writes to `backups/`.

### Scheduling a remote backup

1. Under **Remote backup**, choose the **Destination**: another server over SFTP, with a key, or a network folder already mounted.
2. Fill in the address and the folder, which must exist, then add the **SSH private key**.
3. **Test** checks the connection, **Send now** sends a first archive.
4. Turn on **Automatic**, choose the interval, then **Save**: this block has its own button.

The **Overview** warns when a send fails or when the last backup is too old.

### Restoring

> A restore replaces the existing data and cannot be undone. Make a backup of the current state first.

1. Under **Sensitive zone**, choose the scope, then **Restore…**
2. Choose the archive and type `RESTORE` to confirm.
3. If the database is replaced, everyone is signed out, you included.
4. **Do again what was done since the backup**: disabled accounts, revoked tokens and changed passwords come back to their old state.

An archive too large for the browser (more than 500 MB by default) is refused: raise `APP_MAX_RESTORE_MB` in `.env` on the server, then restart.

Try a restore once, on another machine, before you need it: it is the only proof that your backups work.

### Changing database

The application uses a local SQLite file, which suits most installations. To move to PostgreSQL:

1. Create an **empty** database, then fill in **Connection** and click **Test**.
2. **Simulate** counts what would be copied, without writing anything.
3. **Migrate and switch** suspends writing, copies, checks, then restarts on the new database.

**Go back to SQLite** does the reverse. If the PostgreSQL server no longer answers, run `./elpis db use sqlite` on the server, then restart: the application starts again on the local file, without what has been written since the switch.

## Monitoring the application
<!-- help: admin-monitoring -->

### Every day: the overview

**Overview** is enough in most cases. **To review** lists what needs your attention, with a button that leads to the right page or acts directly. **Services** gives the state of each service; **Test all** checks them all again.

### Metrics

**Metrics** shows usage over 24 hours, 7 or 30 days: active users, tokens, speed, latency, failures, disk. **Options** chooses the indicators shown, exports the data as CSV and gives the address and the token of the Prometheus collection.

| You wonder… | Look at |
|---|---|
| Is the engine too slow? | The average speed and the 95th percentile latency |
| Who uses the engine most? | Tokens by user, and **By account** in **Activity** |
| Do we need more capacity? | Memory, disk, and the peaks by user |

### Activity: understanding one answer

**Activity** › **Runs** lists each chat turn, routine, subagent and image, with its duration, its tokens and its status. Click a row to see its timeline: each model call and each tool. The content of the messages is not in the list.

**Tool calls** ranks the tools by calls, failures and duration. A tool that fails often usually points to a stopped service or a network profile that is too strict.

### Technical logs

**Logs** › **Technical** shows the last 300 lines, then the live stream. Filter by level, service or text. On the server, `./elpis logs main -f` gives the same thing.

## The security log
<!-- help: admin-security-log -->

It records who did what: sign-ins, accounts, rights, settings, backups, exports, commands, destinations asked for by the sandboxes. Each line is signed: a change or a deletion shows. Only administrators can read it, and each search is itself recorded.

[Filter the security log and open a line](media/help/en/admin-log.webm)

### Searching

1. Open **Logs** › **Security**.
2. Choose the period, then a category, an account, an IP address or a result.
3. Click a line to see its detail. **This account**, **This IP** and **This action** search for similar lines.

### Exporting and verifying

- **Export**: CSV for a spreadsheet, JSONL for an investigation. JSONL keeps the signatures. 366 days at most.
- **Verify integrity** checks the signatures and looks for missing lines over the period. An anomaly does not always mean an attack: a server that stopped abruptly also leaves a trace. Keep the export and compare it with your central copy.

### Keeping it

In **System** › **Logging**:

- **Retention period**: 365 days by default, between 180 and 1,095.
- **Freeze the purge**: during an investigation, nothing is deleted any more. The reason is required and recorded.
- **Forwarding**: copy the log to a central server, out of reach of whoever controls this one. The sending is set up on the server; the page shows its state, and **Write a test event** checks the chain from end to end.

If the page asks for it, run `sudo ./elpis audit setup` on the server.

## Maintaining and updating
<!-- help: admin-upkeep -->

### Automatic cleaning

Each day, the server deletes old data and compacts the database. In **Maintenance**, choose the hour (6 a.m. by default) and how long each kind of data is kept: metrics and tool calls 90 days, usage, search index and routine runs 180 days. 0 = no limit.

Chats are not concerned: **Recent chats** is what limits them.

### Updating

On the server, in the application's folder:

```bash
./elpis upgrade
```

The command makes a full backup, fetches the new version, rebuilds, restarts, then checks everything. Choose a quiet time and read `CHANGELOG.md` first. An update cannot be undone from the console: the way back is described in `docs/operations/rollback.md`.

### Useful commands

| Command | Use |
|---|---|
| `./elpis doctor` | Full check, with what to do for each problem |
| `./elpis status` | State of the services |
| `./elpis logs main -f` | Live log (`main`, `admin` or `toolhost`) |
| `./elpis restart` | Restart |
| `./elpis backup` | Full backup |
| `./elpis vault status` | State of the secrets key |
| `./elpis auth status` | State of the sign-in providers |

If the services were installed with `sudo ./elpis service install`, put `sudo` in front of the commands that read the data: `doctor`, `backup`, `vault`, `auth`, `db`.

## Fixing a problem
<!-- help: admin-troubleshooting -->

Start with **Overview**, then `./elpis doctor`. Ask the person for the time and the text of **Copy details**: you will find the answer in **Activity**.

### Nobody can sign in

- **The page does not open**: `./elpis status` on the server, then `./elpis logs main`.
- **Your organization's sign-in service is down**: sign in with a local administrator, or run `./elpis auth off`.
- **All the administrators are disabled**: `./elpis auth reactivate <account>`.

### One person cannot sign in

- Check in **Accounts** that the account is active, then reset the password.
- With your organization's account, the message shows a **Reference**. Search for it in the security log: the line gives the cause, most often a missing group.
- "Too many attempts": wait a moment.

### Answers do not come

- **Inference** › **Test the connection**. Unreachable: check the machine of the engine, its address and its port.
- The engine answers but one person sees no model: look at **Result** in their settings.
- Everything is slow at busy times: see the running requests in **Activity**, then set **Requests per account**.
- The model never uses its tools: **Capabilities** gives the option to add to the engine.

### Commands fail in the sandbox

- **A download is refused**: the account's network profile. **What the sandboxes see** says what refuses it. Unless the profile blocks everything, the security log gives the destination asked for.
- **`sudo` is refused**: normal when **Sudo** is refused in **Limits & policy** › **Advanced**.
- **No sandbox starts**: check in **Limits & policy** that the Docker image is loaded, then `./elpis doctor`.
- **Writes are refused**: quota reached or disk full. Raise the quota in **Accounts** or free some space.

### Keys are to be entered again

The key of the secrets vault has changed or is missing. `./elpis vault status` says so. Put the original key back if you have it: every secret becomes readable again. Otherwise, enter them again.

### A suspected intrusion

1. Disable the account concerned, or use **Revoke all sessions** if in doubt.
2. Click **Freeze the purge** in **Logging**, so that nothing is deleted.
3. Export the security log as JSONL and use **Verify integrity**.
4. Replace the keys of the shared connectors and the passwords concerned.

### Going further

The technical documentation is in the `docs/` folder of the application: configuration, operations, sign-in providers, security log events.
