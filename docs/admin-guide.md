# Administration

## The administration console
<!-- help: admin -->

The console sets up the application for everyone. **Help for this page**, at the bottom of its panel, opens this guide at the chapter of the page on screen.

[Find a setting from the console search](media/help/en/admin-search.webm)

### Who sees what

| Role | In the console |
|---|---|
| **User** | Nothing: neither the icon nor the console |
| **Moderator** | **Home** and **Activity**, read-only, without the security log |
| **Administrator** | Everything |

An administrator can also run commands on the server through some settings: give this role to as few people as possible.

### Opening the console

1. In the chat, click the shield icon **Administration**, at the bottom of the panel. The session is shared: you are already signed in.
2. The console opens on **Home**. The panel holds the families of pages: click one to unfold its pages.
3. **Back to chat** takes you back to the chat.

If you administer more than you chat, turn on **Open on sign-in** in the account menu of the console.

### Reading a page

Each page is a list of rows: a name, the value in use, a control. The settings that most installations never touch are under **Advanced settings**, which says how many are still at their default value. A changed setting has an arrow that brings its default value back.

### Changing a setting

[Change a console setting, then save it from the bottom bar](media/help/en/admin-save.webm)

1. Change one or more values. A bar counts them at the bottom of the page.
2. **View** lists each change, before and after, and lets you go back on a single one.
3. Click **Save**, or press `Ctrl+S`. The message **Changes saved** confirms.

- Nothing is written until you save. Leaving the page with changes in progress asks whether to stay, discard or save.
- If another administrator changed the same value in the meantime, the console says so and lets you keep theirs or yours.
- Most settings apply at once. The others show the banner **Restart required**, with **Details** and **Restart**. Answers being written finish before the restart.
- What acts on something that runs (stopping a sandbox, signing everyone out, sending a backup) acts immediately, without the bottom bar.

### Finding a page or a setting

| Key | Effect |
|---|---|
| `Ctrl+K` | Search for a page, a setting, a folder or an action |
| `↑` `↓`, `Enter` | Choose a result, open it |
| `Ctrl+S` | Save the changes on the screen |

The search also starts actions: **Download a backup**, **Create an account**, **Add an engine**, **Test all connections**, **Restart the server**, **Revoke all sessions**.

### The pages at a glance

| Family | Pages |
|---|---|
| **Home** | What needs you, the state of the services, the day so far |
| **Activity** | **Metrics**, **Runs**, **Tool calls**, **Technical log**, **Security log** |
| **Models** | **Engines**, **Compaction**, **Voice**, **Images**, **Video** |
| **Assistant** | **MCP servers**, **Subagents**, **Routines**, **Prompts**, **Controlled machines** |
| **Sandbox** | **Resources**, **Network**, **Background tasks**, **Containers**, **Tool hosts** |
| **Users** | **Accounts**, **Groups and rights**, **Passwords**, **Sessions**, **SSO**, **External access** |
| **Appearance** | **Identity**, **Welcome screen**, **Sign-in page**, **Skins**, **Language** |
| **Beta features** | One switch per feature still being tried |
| **Data** | **Backups**, **Database**, **Retention**, **Security log**, **Folders** |
| **System** | **HTTPS**, **Secrets**, **Version**, **Changed settings**, **History** |

## Setting up a new installation
<!-- help: admin-setup -->

On a new installation, **Home** shows **First steps**: the engine, HTTPS, the passwords, the accounts, the backup, and a first conversation. Each step opens where it is and is ticked once done. **Later** puts one aside.

The whole list, in order, before you open the application to other people:

1. **Change the temporary administrator password**, if the installation gave you one.
2. **Turn on HTTPS**: **System** › **HTTPS**. Without it, passwords and cookies travel unencrypted. See [Turning on HTTPS](#turning-on-https).
3. **Connect an engine**: **Models** › **Engines**. See [Connecting models](#connecting-models).
4. **Choose the password rule**: **Users** › **Passwords**. By default, there is none.
5. **Choose the network of the sandboxes**: **Sandbox** › **Network**. By default, a sandbox has no network. See [Setting up the sandboxes](#setting-up-the-sandboxes).
6. **Set the rights, then create the groups and the accounts**: **Users**. See [Managing accounts and groups](#managing-accounts-and-groups).
7. **Schedule a remote backup**: **Data** › **Backups**. See [Backing up and restoring](#backing-up-and-restoring).
8. **Name the instance**, in **Appearance** › **Identity**, and choose its language, in **Language**.
9. On the server, run `./elpis doctor`: it checks the whole installation and says what is missing.

### Before you open it to the team

- Sign in with an ordinary account, in a private window, and send a message: you see what the others will see.
- Check that a second administrator exists, with a local password: you will not be locked out if yours is lost.
- Keep a copy, off the server, of `config.json`, `.env`, `mcp.json` and the key of the secrets vault: backups do not contain them. **Data** › **Folders** gives their location.

## Managing accounts and groups
<!-- help: admin-accounts -->

An account belongs to one person. A group gives the same rights to several accounts at once: set the rights on groups and keep the exceptions of an account for special cases.

### Creating an account

[Create an account in the console: username and temporary password](media/help/en/admin-accounts.webm)

1. Open **Users** › **Accounts**, then click **Create an account**.
2. Enter the **Username** and a **Temporary password**, then choose the role and the groups.
3. Create it and pass the password on to the person. They have to change it the first time they sign in.

### Creating a group

[Create a group and add its members](media/help/en/admin-groups.webm)

1. In **Accounts**, click the picture of each future member, then **Add to a group** › **Group**. Without members, click **Group** above the table.
2. Enter its name. To add a member later, open the row of the account, then its **Groups**.
3. Give it its rights in **Groups and rights**. A new group has none of its own: its members keep those of all accounts.

In **Accounts**, a click on the name of a group shows its members only; the pencil and the trash can beside it change or delete the group.

### Changing an account

Click its row. It opens on:

- its **Role** and its **Groups**;
- its **Exceptions**: a right that differs from what its groups give;
- its **Folder**, the location of its files on the server;
- its **Tokens**, personal tokens and authorized applications, with **Revoke all**;
- its password, and the buttons to disable or delete it.

### Password, departure, deletion

| You want to… | Do this | What happens |
|---|---|---|
| Give a new password | **New password** | The person changes it at their next sign-in |
| Block an account | **Disable** | Sessions closed, tokens revoked, routines blocked. **The data is kept**, and you can enable it again |
| Cut its external tools only | **Revoke all** | Tokens and authorized applications stop working; the person can still sign in |
| Delete an account | **Delete** | **Its chats are deleted for good.** The console then asks what to do with the sandbox |

When someone leaves, disable the account first. Delete it only once nobody needs its content any more.

If you keep the sandbox of a deleted account, its files stay on the server, in a renamed folder that the console does not show. A new account with the same name never inherits it.

An account from your organization's sign-in service is created again at the person's next sign-in if you only delete it: to forbid access, disable it.

The application refuses to delete, disable or demote the last administrator with a local password.

### Several accounts at once

Click the pictures of the accounts to select them: you can add them to a group, take them out of the one on screen, revoke their tokens or delete them together. The search field takes a name or a group.

## Deciding who can use what
<!-- help: admin-rights -->

**Users** › **Groups and rights** is one table: a row for each right, a column for all accounts, one for each group. Click a cell to change it.

### Which rule wins

For each right, the application reads in this order:

1. **The account's own exception**, when it has one.
2. **Its groups.** In several groups, the widest applies.
3. **The value of all accounts.**

A value in grey is the one of all accounts: the group has nothing of its own. An administrator has every right. Two of them still follow the table: the disk, and a network profile given to the account as an exception.

> To close something to most people, refuse it to all accounts and allow it to a group. A group cannot take away from its members what another of their groups gives.

### The rights

| Right | What it opens | By default |
|---|---|---|
| **Engines** | The engines the accounts can use | All |
| **Load a model** | Loading and unloading the models of the engine | Allowed |
| **Images and video** | Images and videos, and the Studio | Allowed, once an engine is set |
| **Routines** | Creating and launching routines | Allowed |
| **Sandbox network** | The network profile of the sandbox; at its choice, the account picks one in its settings | Free choice, without network until then |
| **Sandbox disk** | The room given to the files of each sandbox | 5 GB |
| **Controlled machines** | The machines the assistant can control | All those declared |
| **Model choice** | Choosing the model and the engine, in the chats and the routines. Refused: those of the console | Allowed |
| **Personal key** | The outside services an account can connect with a key of its own | **None** |
| **Office preview** | Word, PowerPoint and Excel in the editor | Allowed |

**Model choice** only takes the choice away from the screens. What an account can really reach is set by **Engines**.

### Outside services

An outside service receives the messages, the files read and the results of tools. That is why **Personal key** is closed until you open it.

Closing a service later does not erase the connections that people had added: they stay in their settings, marked as closed, and no longer work. The engines that you declare in the console do not depend on this right.

### Beta features

**Beta features** lists the features still being tried. On **No**, a feature is no longer offered to any account; what it holds is kept and comes back with **Yes**. Open pages follow once reloaded.

| Feature | For the accounts |
|---|---|
| **Projects** | Offered to everyone |
| **Approvals** | Off: each account turns it on in **Settings** › **Approvals** |

### Limits set elsewhere

| To limit… | Go to |
|---|---|
| Voice | **Models** › **Voice** |
| What subagents and routines consume | **Assistant** › **Subagents**, **Routines** |
| Administrator rights in the sandbox | **Sandbox** › **Resources** |
| Tools used from another application | **Users** › **External access** |
| The choice of skin | **Appearance** › **Skins** |

## Passwords and sessions
<!-- help: admin-sessions -->

### The password rule

**Users** › **Passwords** offers four rules: **No rule**, **12 characters**, **Strict** (14 characters, uppercase, digit and symbol) and **Custom**, where you set the length and the required characters. The rule applies when a password is created or changed: existing passwords keep working. To apply it to everyone, give new passwords.

### Session length

In **Users** › **Sessions**:

| Setting | Effect | By default |
|---|---|---|
| **Sign-in duration** | The person then signs in again | 24 hours |
| **Without activity** | Signs out after this idle time | Never |

Both durations apply as soon as they are saved. **Cookie** says whether the session travels over HTTPS only.

### Signing everyone out

**Sign everyone out** closes every session except yours, at once. **It also revokes all the personal tokens and authorized applications, yours included**: connected tools will have to be authorized again. Use it after an incident or a doubt about a stolen session.

For one person, disable their account or give a new password from **Accounts**.

## Signing in with your organization's accounts
<!-- help: admin-sso -->

With **SSO**, people sign in with the account they already have in your organization. The application never sees their password. It speaks OpenID Connect: a directory is connected through a service that offers this protocol.

### What you need

- The https address people type to reach the application, entered in **Application address**.
- HTTPS turned on.
- **An administrator with a local password**, kept as a way back in. Do not link your own administrator account.
- At the provider: a confidential client, and a group that contains the people allowed to sign in.

The page says what is still missing, with the button that leads to it.

### Adding a source

1. In **Users** › **SSO**, click **Add a source**, then choose the provider.
2. Enter its **Name**, shown on the sign-in button, and the address of its **Issuer**, exactly as the provider announces it. The address, the certificate and the keys are checked.
3. **To declare** gives the addresses to copy to the provider. Then enter the **Client ID** and the **Client secret**.
4. Enter at least one value in **Admitted groups**. Only their members can sign in.
5. Save, then click **Try with an account** and sign in with a real account. The trial creates nothing and shows what was received and which rights would be given.
6. Click **Turn on**, then check in a private window, as an ordinary person would.

To change an active source, turn it off first: this closes the sessions of its accounts.

### People who already have an account

A local account with the same name is not taken over automatically. In the source, under **Accounts to link**, click **Link an account**, choose the local account and enter the identifier sent by the provider. At their first sign-in, the person enters their old password once, unless you chose **Without former password** after checking their identity yourself.

### Roles, groups and second factor

- **Synchronized roles** and **Synchronized groups** follow the provider's groups, at each sign-in. Without them, a new account is an ordinary user.
- The application has no second factor of its own: it can require that the provider proves one. This is mandatory to give the administrator role through a group.

### When someone leaves

Remove them from the admitted group at the provider and disable their account here to cut everything at once. Otherwise, their tokens and routines only stop once the **Recheck** delay is over (14 days by default).

### Reserving the local password for administrators

Once everything works, **Local password** can be reserved for administrators. The tokens and routines of the other local accounts are then suspended until you go back.

> **If nobody can sign in any more**, run `./elpis auth off` on the server: it turns off every source and reopens the local password to everyone.

## Connecting models
<!-- help: admin-models -->

**Models** › **Engines** lists the engines offered to the accounts: your own servers and outside services.

### Adding an engine

1. Click **Add an engine**.
2. Enter its **Address**. It is tried as soon as it is typed: the type, the model and the context are read from the engine.
3. If it asks for one, enter its **Key**.
4. Give it a **Name** and save. It appears in the model list of every account that has the right to it.

A click on a row shows what the engine answers: context, tools, reasoning, metrics. This is the first place to look when a model ignores the tools or shows its reasoning in the answer. **Test** reads it again.

| Type | Choose it for |
|---|---|
| llama.cpp | Loading and unloading models from the chat |
| vLLM, SGLang | Many simultaneous users; the model is chosen when the server starts |
| OpenAI compatible | Any other server; no metrics, estimated token counts |

**Context** stays empty in most cases: it is read from the engine. If the engine does not give it, enter it: without it, long chats are not summarized.

> An outside service receives the messages of everyone who chooses it, on your key and at your expense. Restrict it to a group with the **Engines** right if necessary.

### Sharing the engine fairly

**Requests per account** limits the requests that one account sends at the same time, chats, subagents and routines combined. The others wait their turn. 0, the default, sets no limit: give a value if one person can fill the engine.

### Compaction of long chats

**Models** › **Compaction** has long chats summarized when their context fills up. **Trigger at** sets from when; each account can choose another threshold. The `/compact` command works in every case. A **Dedicated engine**, smaller and faster, can write the summaries.

### Prompts

**Assistant** › **Prompts** holds the instructions given to the model: start of every chat, compaction, memory, reading of screens. A change applies at the next call, without a restart. An edited text is marked and no longer follows the updates of the application; **Original text** brings it back.

Change them sparingly: a sentence added here goes with every message of every account.

## Voice, images and video
<!-- help: admin-media -->

These services run elsewhere, often on another machine. The application only calls them, at the address you give. An empty address turns the service off.

### Voice

1. Install the services. Their scripts are in `deploy/voice/`, on the server.
2. In **Models** › **Voice**, enter the address of **Dictation**, of **Read aloud**, or of both. Each one is tried as soon as it is typed.
3. Save. Each person then turns on dictation or reading aloud in their own settings.

- The browser only gives access to the microphone over HTTPS.
- **Vocabulary**: enter your proper nouns, business terms and acronyms. It is the most effective setting against recognition errors.

### Images

1. In **Models** › **Images**, enter the address of the engine, and its key if it requires one.
2. Save. The accounts that have the **Images and video** right can use it.
3. **Kept per account** says how many images are kept (50 by default). **The oldest ones are deleted.** The maximum size and the number of images per request are set on the same page.

The saved key is tied to the address: if the engine changes machine, enter it again.

### Video

**Models** › **Video** offers videos in the Studio to the same accounts. Computing time grows quickly with duration and size: start with short values.

## MCP tools, computers and secrets
<!-- help: admin-tools -->

### Servers shared with everyone

**Assistant** › **MCP servers** lists the servers of the instance, then the tools of the application itself.

1. Click **Add a server** and enter its **Address**. It is tried as soon as it is typed, and its tools are listed.
2. If it asks for a key or a password, enter it. It is kept encrypted on the server and never shown again.
3. Save. The server is offered to every account from the next message.

- The switch of a server offers it or takes it away, without deleting it.
- A server declared in `mcp.json` is changed in that file; **Read mcp.json again** takes the changes in.
- **At first**, on the tools of the application, says which ones are on in a new chat.

An ordinary account can add servers of its own, but only at an address that is not internal.

### Tools for other applications

**Users** › **External access** lets each account use its tools from a code editor or a script, with a token created in its settings. You set:

- the **Allowed tools** (files, commands, Git, browser…): removing a family takes effect at once, even for existing tokens;
- the **Token lifetime** (90 days by default) and the number of **Tokens per account** (20 by default).

**OAuth authorization** lets an application ask the person for access, without copying a token. **Applications** lists those already known; removing one withdraws all its authorizations.

Turning off the access on this page stops all of it at once.

### Controlling a computer

1. In **Assistant** › **Controlled machines**, **Install the agent** gives the command to run on the target machine. At the end, it shows a token.
2. Click **Add a machine**, then enter a name, the system, the address and the token.
3. Choose who can use it with the **Controlled machines** right, in **Groups and rights**.

> Whoever has access to a machine can do everything its open session can do. Use a dedicated machine, on a trusted network, with an account that has few rights.

### Memory of visited sites

On the same page, **Screen memory** lists the sites whose layout the assistant has learned. **Learn again** has a site read again after a redesign; **Forget** erases it.

### Secrets

**System** › **Secrets** groups the keys given in the console: engines, MCP servers, images. A value can be replaced, never read again. A key that is no longer readable is marked: enter it again.

They are encrypted with a key kept on the server, outside the backups. `sudo ./elpis vault setup` creates it, `./elpis vault status` checks it. **Copy it to a safe place, away from the backups**: without it, every secret has to be entered again.

## Setting up the sandboxes
<!-- help: admin-sandbox -->

Each account works in its own container, isolated from the others. These pages set what it can consume and reach.

### Resources

In **Sandbox** › **Resources**:

| Setting | By default | Applies |
|---|---|---|
| **Memory** | 2 GB | At the next start of the sandbox |
| **Processor** | One full core | At the next start |
| **Processes** | 512 | At the next start |
| **Command duration** | 10 minutes | From the next command |

These limits are **per sandbox**: multiply the memory by the number of people active at the same time before raising it. The disk is a right: **Sandbox disk**, in **Groups and rights**.

**Disk warning** warns the model at 85% and **Write refusal** refuses writes at 97%, on the disk of the account or of the machine. Deletions stay possible.

### Choosing the network

[Create a network profile limited to a few addresses](media/help/en/admin-network.webm)

A network profile says what a sandbox can reach. Each person chooses one in their settings or with `/sandbox`, unless you give one to its group or its account in **Groups and rights**.

The page draws the selected profile: the sandbox, Elpis, which checks every outgoing connection, and the destinations. A switch allows or refuses a destination. A click on an element opens its settings beside the drawing.

| Destination | What it allows |
|---|---|
| A **group** | The sites, addresses and IP networks it holds. Groups are common to all profiles |
| **Git repositories** | The Git tools of the assistant and of the editor |
| **Other destinations** | All Internet sites, and the local network, the host machine or cloud metadata if you turn them on |

1. In **Network**, click **New** beside **Profiles** and give the profile a name and a description: people read them when they choose.
2. Click **New** beside **Destinations**, name the group and add its addresses: a site by its exact name (a subdomain is added separately), an IP address or an IP network. You can paste a whole list. The new group is allowed for the selected profile; its switch allows it for another one.
3. Click **Elpis** to limit the ports, for example `443`, or to give the DNS server to ask for the names your groups do not list: they must lead to an address of these groups.
4. Under **Test an access**, still in **Elpis**, type a destination, for example `github.com:443`. The console says whether the profile allows it, before you save. If it is refused, it says why and offers to allow it.
5. Save. The profile applies within 15 seconds to the sandboxes in use, programs already running included, without restarting them. The connections it no longer allows are cut.

- A profile that allows no group and no other destination has no network.
- A change to a group applies to every profile that uses it. The settings of the group name them.
- **Other destinations** refuses the local network, the host machine and cloud metadata until you turn them on; the last two require the first. To open one internal service only, put its address in a group and allow this group.
- In a group, only their exact address opens the host machine and cloud metadata: a site or an IP network that leads to them does not.
- An account whose profile was deleted has neither network nor Git repositories until it gets another one.
- Whatever the profile, commands open TCP connections over IPv4 only: `ping` and UDP do not work. A sandbox has at most 256 connections open at a time, and 6,000 connections and names per minute.
- The fallback profile, for the accounts that have no other, is always without a network. It cannot be deleted.

### Git repositories

The Git tools of the assistant and of the editor go through a relay on the server, not through the sandbox network. **Git repositories** therefore has its own rule: **All** by default, **Selection** to list servers or organizations, or **Git accounts** to keep only the repositories covered by each person's Git accounts. Its switch refuses them all. The refusals of an open profile also apply to these tools; a chosen server escapes them, except for cloud metadata. A Git server installed on the Elpis machine goes in **Selection**.

A `git` command typed in the terminal follows the network of the profile.

For nothing to leave the sandbox, turn off every destination, **Git repositories** included. Remote MCP servers and controlled computers are called by the application, outside the sandbox: they follow their own settings.

### What the model knows

The network level, the allowed domains and ports and the chosen Git servers are given to the model at each turn. With an external provider, this text therefore leaves with the chat.

### Administrator rights

**Administrator rights**, in **Resources**, allows `sudo` in the sandbox to install system packages, whatever the network profile. Refused, the system of the sandbox is read-only. After a change, the page offers to recreate the sandboxes already running.

### Background tasks

**Sandbox** › **Background tasks** limits the commands that continue after the answer: 3 per chat, 5 per account and 24 hours at most by default. **Wake-ups per hour** prevents a chat from restarting endlessly.

### Sandboxes in use

**Sandbox** › **Containers** shows them, with their processor and memory. **Stop** interrupts what is running in one; deleting it also loses the packages installed, never the files. **Stop the idle ones** stops those unused for longer than **Idle after** (24 hours by default).

**Tool hosts** only matters if you spread the sandboxes over several servers: you see where each account is. **Move** also moves its files, **Assign only** does not.

## Limiting subagents and routines
<!-- help: admin-automation -->

Subagents and routines call the model without anyone writing a message. Limit them if your engine is shared.

### Subagents

In **Assistant** › **Subagents**:

- **Launches per turn** (12 by default) and **Tokens per turn** (0 = no limit) cap what one message can trigger.
- **Read-only**: a chosen type changes no file.
- **Thinking** and **Thinking budget** set how much each type thinks: more quality, but slower.
- **Background time**: beyond it, the agent stops and gives its report.
- **Web session of the account**: allowed, an account can lend its browser session to its agents. Forbid it if your people have access to sensitive sites.

### Routines

Who can create routines is a right: **Routines**, in **Groups and rights**. In **Assistant** › **Routines**:

- **Per account** (5 by default) is the number of simultaneous runs of one account. Beyond it, a run waits up to **Maximum wait** (15 minutes by default), then is skipped.
- **Public webhooks**: turned off, no routine can be started by an outside call.
- **Denied tools** withdraws families of tools: a routine runs without anyone to watch it.
- **Routines of the accounts** shows them all, with their last run, and lets you pause one.

## Identity and appearance
<!-- help: admin-identity -->

### Name, logo and language

In **Appearance**:

- **Identity**: the **Name** and the **Logo** replace those of the application and of the assistant, for everyone.
- **Welcome screen**: image or pictogram shown before the first message, and the mascots offered.
- **Sign-in page**: title, subtitle, logo and colors, those of the default skin unless you turn off **Skin colors**. This is the only page visible without an account: write nothing internal there.
- **Language**: the **Default language** is that of the sign-in page and of accounts that have not chosen one. Everyone chooses theirs in their settings.

### Skins

In **Appearance** › **Skins**, the switch of a skin offers it to the accounts, and **Default** chooses the one of accounts that have not chosen any.

- **Choice of the accounts**: **Enforced**, everyone gets the default skin and keeps only the light or dark mode. The skin each one had chosen comes back when you free the choice.
- **Personal skins**: allowed by default, each account can create its own, up to 10.
- **Olivia**, the default skin of a new instance, shows its own name, logo and animated mascot: the logo replaces your images in the side panel, the conversations, the new chat and the sign-in page.
- **Create a skin** starts from an existing one, with a live preview.
- **Import** adds a package, turned off until you have looked at it.
- If you delete a skin, the accounts that use it go back to the default one.

## Turning on HTTPS
<!-- help: admin-https -->

HTTPS encrypts what travels between the browsers and the server. It is also required for the microphone, for browser notifications and for your organization's sign-in service.

1. On the server, install the front end: `sudo deploy/caddy/install_caddy.sh`. If your organization provides a certificate, add `--cert` and `--key`, followed by the two files.
2. In **System** › **HTTPS**, check that Caddy is found on this server.
3. Turn HTTPS on and confirm. The application restarts and takes you to the new address.
4. Give the new address to the team: the old one no longer answers.

- Without a certificate from your organization, the server creates its own authority. Browsers warn until it is installed on the workstations; the server offers it at `http://<server>/ca.crt`.
- The console checks that the front end answers before it cuts direct access: you cannot lock yourself out with this button.
- **Turn HTTPS off** does the reverse. Everyone has to sign in again.
- Without HTTPS, **Listening** chooses between this server only and the whole local network, **in clear text**.

## Backing up and restoring
<!-- help: admin-backup -->

Everything is in **Data** › **Backups**.

### What a backup contains

| Content | What it holds |
|---|---|
| **Full** | Database, memory, sandboxes, generated images, skins, skills, security log |
| **Database** | Accounts, chats, settings of accounts, memory, encrypted secrets |
| **Sandboxes** | The files of each account |

**Not included, to be copied separately**: `config.json`, `.env`, `mcp.json` and the key of the secrets vault. The editor's file history is not included either.

An archive holds everyone's content: keep it as carefully as the server itself.

### Making a backup now

Under **Now**, choose the content, then click **Back up**. The window shows the progress; you can cancel. On the server, `./elpis backup` does the same and writes to `backups/`.

### Scheduling a remote backup

1. Turn on **Remote backup** and enter the **Address** of the destination: `sftp://account@server/folder`, or the path of a network folder already mounted, for example `/mnt/nas/elpis`. The folder must exist.
2. Over SFTP, upload the **SSH private key**.
3. Choose the **Frequency** and save.
4. **Send now** sends a first archive.

**Home** warns when a send fails or when the last backup is too old.

### Restoring

> A restore replaces the existing data and cannot be undone. Make a backup of the current state first.

1. Under **Restore**, choose the content, then click **Choose an archive**.
2. Type `RESTORE` to confirm.
3. If the database is replaced, everyone is signed out, you included.
4. **Do again what was done since the backup**: disabled accounts, revoked tokens and changed passwords come back to their old state.

An archive too large for the browser (more than 500 MB by default) is refused: raise `APP_MAX_RESTORE_MB` in `.env` on the server, then restart.

Try a restore once, on another machine, before you need it: it is the only proof that your backups work.

### Changing database

The application uses a local SQLite file, which suits up to about twenty people at once. To move to PostgreSQL, in **Data** › **Database**:

1. Create an **empty** database on the PostgreSQL server.
2. Under **Move to PostgreSQL**, enter its address and its password. It is tried as soon as it is typed.
3. **Simulate** counts what would be copied, without writing anything.
4. **Migrate and switch** suspends writing, copies, checks, then restarts on the new database.

**Go back to SQLite** does the reverse. If the PostgreSQL server no longer answers, run `./elpis db use sqlite` on the server, then restart: the application starts again on the local file, without what has been written since the switch.

## Monitoring the application
<!-- help: admin-monitoring -->

### Every day: Home

**Home** is enough in most cases. It says whether everything works, lists what needs you with the button that settles it, and gives the state of each service. **Test all** checks them all again.

### Metrics

**Activity** › **Metrics** shows charts over a day, 7 days, 30 days or the dates of your choice, up to a year; **Live** follows the last ten minutes. The filters by user, origin, model and tool add up and apply to every view, except **Server**.

| View | Shows |
|---|---|
| **Overview** | Six main figures and their change since the previous period; the one you press fills the large chart |
| **Usage** | Tokens, accounts, busy hours, messages, routines |
| **Models** | Replies, speed and duration of each model, cache, failures |
| **Tools** | Calls, slowest tools, failures, files written |
| **Server** | Processor, memory, disk, folders, sandboxes, database |
| **Explore** | Any measure, split as you like |

- **Zoom**: click a day to open it, or drag over several days.
- **Follow a figure**: click an hour to list its runs or its tool calls, a bar to filter on its name, a point to open its run.
- **Enlarge** opens a chart with its table and its CSV file.

At the top right, one button exports the whole view as CSV, another gives the address and the token of the Prometheus collection.

| You wonder… | Look at |
|---|---|
| Is the engine too slow? | **Models**: **Speed** and **Reply duration** |
| Who uses the engine most? | **Usage**: **Accounts** |
| Do we need more capacity? | **Server**: **Memory** and **Disk** against their capacity |

### Runs: understanding one answer

**Activity** › **Runs** lists each chat turn, routine, subagent and image, with its duration, its tokens and its state. Click a row to see its timeline: each model call and each tool. The content of the messages is not in the list.

**Activity** › **Tool calls** gives, for each tool, its calls, its failures and their causes. A tool that fails often usually points to a stopped service or a network profile that is too strict.

### Technical log

**Activity** › **Technical log** shows the last lines, then the live stream. Filter by level, service or text. On the server, `./elpis logs main -f` gives the same thing.

## The security log
<!-- help: admin-security-log -->

It records who did what: sign-ins, accounts, rights, settings, backups, exports, commands, destinations asked for by the sandboxes. Each line is signed: a change or a deletion shows. Only administrators can read it, and each search is itself recorded.

[Filter the security log and open a line](media/help/en/admin-log.webm)

### Searching

1. Open **Activity** › **Security log**.
2. Choose the period, then a category, an account, an IP address or a result.
3. Click a line to see its detail. **This account**, **This IP** and **This action** search for similar lines.

### Exporting and verifying

- **Export**: CSV for a spreadsheet, JSONL for an investigation. JSONL keeps the signatures. 366 days at most.
- **Verify integrity** checks the signatures and looks for missing lines over the period. An anomaly does not always mean an attack: a server that stopped abruptly also leaves a trace. Keep the export and compare it with your central copy.

### Keeping it

In **Data** › **Security log**:

- **Retention**: 365 days by default, between 180 and 1,095.
- **Freeze**, beside the next purge: during an investigation, nothing is deleted any more. The reason is required and recorded.
- **Forwarding to syslog**: copy the log to a central server, out of reach of whoever controls this one. The sending is set up on the server; the page shows its state, and **Test event** checks the chain from end to end.

If the page asks for it, run `sudo ./elpis audit setup` on the server.

## Maintaining and updating
<!-- help: admin-upkeep -->

### Automatic cleaning

Each day, the server deletes old data and compacts the database. In **Data** › **Retention**, choose how long each kind of data is kept: counters and tool calls 90 days, usage, messages indexed for the search and routine runs 180 days. 0 = no limit. **Purge time** is 6 a.m. by default.

Chats are not deleted: beyond **Recent chats** (100 per account by default), the oldest ones are archived.

### Where the files are

**Data** › **Folders** gives the location and the size of everything the application uses on the server: database, files of the accounts, memory, skills, backups, logs, configuration. The pages concerned recall it at the bottom, and the search finds a folder by its name. **Copy the list** puts it all in the clipboard.

### Finding a change

- **System** › **Changed settings** lists what is not at its default value, with the key to use in `config.json`. **Download config.json** gives the file, without its secrets.
- **System** › **History** says who changed what and when, before and after. **Restore** puts an earlier value back in the page: it is written when you save.

### Updating

On the server, in the application's folder:

```bash
./elpis upgrade
```

The command makes a full backup, fetches the new version, rebuilds, restarts, then checks everything. Choose a quiet time and read `CHANGELOG.md` first. An update cannot be undone from the console: the way back is described in `docs/operations/rollback.md`. **System** › **Version** gives the installed version.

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

Start with **Home**, then `./elpis doctor`. Ask the person for the time and the text of **Copy details**: you will find the answer in **Activity** › **Runs**.

### Nobody can sign in

- **The page does not open**: `./elpis status` on the server, then `./elpis logs main`.
- **Your organization's sign-in service is down**: sign in with a local administrator, or run `./elpis auth off`.
- **All the administrators are disabled**: `./elpis auth reactivate <account>`.

### One person cannot sign in

- Check in **Accounts** that the account is not disabled, then give a new password.
- With your organization's account, the message shows a **Reference**. Search for it in the security log: the line gives the cause, most often a missing group.
- "Too many attempts": wait a moment.

### Answers do not come

- **Models** › **Engines**, then **Test**. Unreachable: check the machine of the engine, its address and its port.
- The engine answers but one person sees no model: look at the **Engines** right, for their groups and in their exceptions.
- Everything is slow at busy times: see the runs in progress in **Runs**, then set **Requests per account**.
- The model never uses its tools: open the row of the engine and read what it says of the tools.

### Commands fail in the sandbox

- **A download is refused**: the account's network profile. **Test an access**, in **Sandbox** › **Network**, says what refuses it and offers to allow it. Unless the profile has no network, the security log gives the destination asked for.
- **`sudo` is refused**: normal when **Administrator rights** is refused in **Resources**.
- **No sandbox starts**: check in **Resources** that the Docker image is there, then `./elpis doctor`.
- **Writes are refused**: room used up or disk full. Give more **Sandbox disk** or free some space.

### Keys are to be entered again

The key of the secrets vault has changed or is missing. `./elpis vault status` says so. Put the original key back if you have it: every secret becomes readable again. Otherwise, enter them again.

### A suspected intrusion

1. Disable the account concerned, or use **Sign everyone out** if in doubt.
2. In **Data** › **Security log**, click **Freeze**, so that nothing is deleted.
3. Export the security log as JSONL and use **Verify integrity**.
4. Replace the keys of the engines and the passwords concerned.

### Going further

The technical documentation is in the `docs/` folder of the application: configuration, operations, sign-in providers, security log events.
