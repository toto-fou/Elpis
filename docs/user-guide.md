# Elpis — User Guide

# Getting started

## Welcome

<!-- help: welcome -->

Elpis is an assistant that does more than answer: it acts, in a workspace of your own. This help explains each feature, with a short clip when a gesture is easier to show than to describe.

### The essentials

1. Sign in with the username and password given to you by your administrator.
2. Write your request in the composer, then press `Enter`.
3. Read the answer, then carry on the chat or click **New chat** to change subject.

The application runs in a browser. There is nothing to install on your computer.

### What the application can do

- **Chat with a language model**, served by your organization or, if the administrator allows it, by an external provider. See [The chat](#the-chat) and [Models and providers](#models-and-providers).
- **Act with tools**: read and write files, run commands, drive a browser, draw charts, keep a memory. See [When the assistant acts](#when-the-assistant-acts) and [Tools and the MCP panel](#tools-and-the-mcp-panel).
- **Work in your sandbox**: an isolated space of your own, with your files, a code editor and a terminal. See [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- **Delegate** part of the work to subagents. See [Subagents](#subagents).
- **Schedule** tasks that run without you. See [Routines](#routines).

Some of these features may be missing from your installation: your administrator decides which ones are turned on.

> **Local by default.** The model, your files and your chats stay on your organization's server. Nothing leaves it, except through what has been explicitly opened: an external model provider, a web browsing tool, or network access granted to your sandbox by the administrator.

### Using this help

To open the help, click your name at the bottom of the sidebar, then **Help**. You can also type `/help` in the composer.

- **The sections are on the left.** One section is displayed at a time. At the bottom of each section, two links lead to the previous and the next one.
- **The help opens on the screen you are on.** From a chat, it shows [The chat](#the-chat); from the routines, [Routines](#routines); with the editor open, [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- **The search field**, **Search the help**, keeps only the sections that contain your word. `Enter` opens the first one.
- **The clips** loop, without sound. A click on a clip pauses it; another click restarts it. If animations are reduced (the **Animations** row of Settings › **Appearance** › **Theme**, or your computer when it is set to **System**), they wait for your click to start.
- Each section has a **Getting the most out of it** part: the shortcuts and options that are rarely found on your own.
- `Esc` closes the help. You find the screen as you left it.

### Signing in

[Entering your username and password, then landing on the home screen](media/help/en/sign-in.webm)

1. Enter your **Username** and your **Password**.
2. Click **Sign in**, or press `Enter`.
3. The home screen appears: a question, above the composer.

Good to know:

- **Accounts are created by an administrator**, or at your first sign-in if your organization connected its own accounts (see below). There is no open registration.
- The eye icon, in the password field, shows what you type.
- **Incorrect username or password**: check what you typed, capital letters in particular. After several failures, the application asks you to wait a few minutes.
- **New password**: if the administrator assigned you a password, the application asks you to choose another one the first time you sign in. Enter it twice, then click **Apply and continue**. The rules (length, capital letters, digits, special characters) are set by the administrator.
- **Nobody can read your password**, not even an administrator. They can only assign you a new one.
- **Session length.** By default, a session lasts 24 hours: after that, the application asks for your username and password again. The administrator can adjust this length, and can close your sessions remotely.

### Signing in with your organization's account

If your administrator connected the accounts of your organization, you sign in with them and not with a password created in Elpis.

- **Single sign-on**: the sign-in page offers a **Sign in with** button, followed by the name of your organization's service. Click it, sign in there as usual, and you come back to Elpis signed in.
- **Local account**: if the page shows the single sign-on buttons, **Local account** opens the username and password form of an account created in Elpis.
- **Your password is managed by your organization.** In Settings › **Profile**, the message **Your password is managed by your organization** replaces the password change. Change or reset it where your organization does it.
- **First sign-in.** If you belong to the authorized group, your account is created automatically; its name is derived from your username.
- **You already had an Elpis account.** At your first sign-in with your organization's account, the sign-in page asks for your Elpis password **one last time**. Enter it and click **Link my account**. After five wrong passwords, the request is canceled: ask your administrator to prepare it again. From then on you sign in with your organization's account only, and the personal API tokens and application access you had created are removed: create them again if you use them. If your administrator verified your identity themselves, the question is not asked.
- **If you are refused.** The message says **Your account is not allowed to use Elpis** when you do not belong to the authorized group, when your account is deactivated or when its name is already taken; **Two-step verification is required** when your organization asks for one; **Your organization's sign-in service is not responding** when that service is down: try again later. A short **Reference** may appear under the message: pass it on to your administrator.
- **Your role and groups** may be set by your organization from your groups there: they then follow them at each sign-in.
- **If you leave the group or your organization**, your account is deactivated at the next check: your sessions end and your tools stop working. Your chats and files are kept.

### The account menu

[The account menu opens with a click on your name, at the bottom of the sidebar](media/help/en/account-menu.webm)

Click your name, at the bottom of the sidebar. The menu shows your name and your role, then offers:

- **Help**: this help.
- **About**: the name and version of the application, and the engine that serves the model. Useful when you report a problem.
- **Sign out**: closes your session on this browser.

To change your photo or your password, open **Settings** (the gear icon, to the right of your name) › **Profile**. See [Settings](#settings).

### Getting the most out of it

- `/help` opens the help without leaving the keyboard. `/settings` opens the settings, `/usage` your consumption.
- Start with [A tour of the interface](#a-tour-of-the-interface) if you are new to the application, then [The chat](#the-chat).
- A specific question? Type a word in **Search the help** rather than browsing the sections.
- If something does not go as expected, see [Troubleshooting](#troubleshooting) and [Frequently asked questions](#frequently-asked-questions).

## A tour of the interface

<!-- help: interface -->

The application fits on a single screen: a sidebar on the left to navigate, the chat in the center, the composer at the bottom. Other views open next to the chat or in its place, and `Esc` takes you back one step.

[Opening a chat, a panel, the More menu, collapsing the sidebar, then returning to a new chat](media/help/en/interface-tour.webm)

### The essentials

1. On the left, click **New chat** to start from a blank page, or a chat in the list to reopen it.
2. In the center, read the chat. Its title is at the top left.
3. At the bottom, write in the composer and press `Enter`.
4. To open a work tool (**MCP**, **Sandbox**, **Routines**, **Projects**, **More**), click its name in the sidebar.

On a new chat, the composer is in the middle of the page, under a question that changes from day to day. It moves down to the bottom of the screen with your first message.

### The sidebar

From top to bottom:

- **The application name** and, to its right, the **Collapse the panel** button (double chevron).
- **New chat**: opens an empty chat.
- **MCP**: opens on the right the panel of the tools the assistant can use. See [Tools and the MCP panel](#tools-and-the-mcp-panel).
- **Sandbox**: opens on the right your file space, with the code editor and the terminal. See [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- **Routines**: your scheduled tasks. See [Routines](#routines).
- **Projects**: chats kept together, with shared instructions, a memory and a folder. See [Projects](#projects).
- **More**: a submenu to **Studio** and **Agents**.
- **Chats**: your chats, from the most recent to the oldest. The magnifying glass searches for a chat; the icon next to it lets you tick several. See [Managing chats](#managing-chats).
- **At the bottom**: your name (the account menu), the bell for [Notifications](#notifications), the gear icon for [Settings](#settings). If you are an administrator or a moderator, a shield opens the console, which has its own help.

A colored dot to the right of **MCP** or **Sandbox** shows that the panel is open. A feather to the right of a chat shows that an answer is being written there. In front of its title, a folder marks the chat of a project; the other chats have lines of text.

The **MCP** and **Sandbox** entries can be turned off in Settings › **Features** › **Modules**. An entry that is missing from the **More** menu is not available to your account: ask your administrator.

### The thread

- **The title**, at the top left, is proposed by the assistant after your first message. Double-click it to change it.
- **The three-dot button**, at the top right, opens the **Chat** menu: **Rename…**, **Search**, **Export**, **Archive**, **Delete**.
- **Your messages** are in a frame; the assistant's answers follow, without a frame.
- **Under each answer**, a small line gives the model, the duration and the speed. The actions (copy, regenerate) appear on hover. See [The chat](#the-chat).

### The composer

From left to right, under the text area:

- **+** (**More actions**): attach a file, see the shares you received, insert a skill, a prompt or a template, turn on plan mode, compact the chat.
- **The microphone**, if dictation is available and turned on.
- **Status chips**, when they have something to say: **Plan mode**, **Tasks** with their progress, the share of the model's context window that the chat takes up.
- **The model name**: a click opens the list of models and the settings. See [Models and providers](#models-and-providers).
- **The send button.** During an answer, it becomes a red button that stops it.

### Panels and pages

- **To the right of the chat**: **MCP** and **Sandbox** open a panel. The chat stays visible and narrows. A second click on the sidebar entry, or the panel's cross, closes it.
- **In place of the chat**: **Routines** and the pages of the **More** menu take the center of the screen. `Esc` takes you back to the chat; the **Routines** page also has a back arrow, at the top left.
- **On top of everything**: **Settings** and the help open in a window. `Esc` or the cross closes it.

Opening a page does not close your chat: you find it as it was when you come back.

### Getting the most out of it

- **Save space.** **Collapse the panel** folds the sidebar into a column of icons: new chat, search, MCP, Sandbox, Routines, Projects, More, account, notifications, settings. **Open the panel** unfolds it.
- `Ctrl+Shift+O` opens a new chat from any page, as long as no window is open.
- `Esc` closes what is on top first: a menu, then a window, then a panel, then the open page.
- **Hover over the icons**: each one shows its name, and its shortcut when it has one.
- **Everything can also be done from the keyboard.** `Tab` moves from one element to the next; in a menu, `↑` and `↓` choose, `Enter` confirms.
- **On a narrow screen**, the sidebar hides by itself. The button at the top left of the chat brings it back on top.
- **Change the look of the screen** in Settings › **Appearance**: light or dark theme, skin. The density of the thread and what is displayed under the answers are set in Settings › **Chat** › **Display**. See [Appearance](#appearance).
- The full list of keys is in [Keyboard shortcuts](#keyboard-shortcuts).

# Everyday use

## The chat

<!-- help: chat -->

The chat is the main screen: you write a request, the assistant answers, and the whole exchange is kept. This section covers the composer and everything you can do with a message or an answer.

[Writing a message, sending it, and watching the answer being written](media/help/en/chat-send.webm)

### The essentials

1. Click in the composer and write your request.
2. Press `Enter`, or click the send button on the right of the bar.
3. The answer is written as it goes. The chat gets a title, at the top left.
4. Write the follow-up: the assistant takes into account everything that precedes it in the chat.

`Shift+Enter` starts a new line without sending. To change subject, click **New chat**: one chat per subject gives better answers.

### While the assistant answers

- **An indicator** says what is happening under the assistant's name: **Loading the model** when the server loads the chosen model, **Connecting to tools…**, **Thinking…**, or the name of the tool in progress.
- **The composer** shows the elapsed time, the writing speed and the share taken by the chat.
- **You can already write the follow-up.** The text area stays active: `Enter` starts a new line in it; send once the answer is finished.
- **Nothing is lost if you reload the page**: the answer keeps being written on the server and the display catches up.
- **If the connection drops**, the application retries by itself, twice, and says so: `Reconnecting (1/2)...`.

### Stopping an answer, then continuing it

[Stopping the answer in progress, then resuming it with Continue](media/help/en/chat-stop.webm)

1. During the answer, the send button becomes a red button. Click it to stop.
2. The text already written stays in place. Below it, a box says **Answer interrupted**.
3. Click **Continue**: the assistant completes the same answer, where it stopped. It does not start over.

Good to know:

- The same box appears when an answer is cut because it was too long. Cut while the model was thinking, it says **Thinking interrupted**: **Continue** then makes the model conclude from what it had already thought.
- After you stop while the model is thinking, before the first word of the answer, there is nothing to continue: **Continue** is not offered. Use **Regenerate the answer**.
- If an answer fails, an **Interrupted** line gives the cause (connection lost, timed out, engine busy…) and offers **Resume** or **Try again**. **Copy details** copies the technical message, useful to your administrator.
- When the cause is **context full**, the chat has become too long for the model: the button offered is **New chat**. See [The chat context](#the-chat-context).

### Answering now

[Cutting the thinking short with Answer now to get the answer right away](media/help/en/chat-answer-now.webm)

Some models think before answering. If this takes too long for a simple question:

1. While **Thinking…** is displayed, click **Answer now**, on the right.
2. The assistant stops thinking and writes its answer from what it has so far.

The button is there only while the model is thinking. It disappears as soon as the answer begins.

### Reading the thinking

[Unfolding the assistant's thinking, then folding it back](media/help/en/chat-reasoning.webm)

When the model has been thinking, a **Thinking** line comes before what it writes, with the time spent. In a long piece of work, there is one each time it stops to think.

1. Click **Thinking** to read it.
2. Click again to fold it.

You can also open it while it is being written; it folds when the answer is finished. The thinking is not saved with the chat: when you reopen it later, you find the answers, not the thinking.

### Actions on an answer

[Copying an answer, then regenerating it](media/help/en/chat-message-actions.webm)

Move the pointer over an answer: its actions appear at the bottom right.

- **Copy the answer**: copies the text. The icon turns into a check mark for a moment.
- **Details**: the full record of the answer (tools called, model, durations). `Esc` closes it.
- **Regenerate the answer**: erases the answer and asks for a new one to the same question.
- **Read aloud**: present if voice playback is available.

### Correcting a message and resending it

[Editing your last message and resending it to get a new answer](media/help/en/chat-edit.webm)

1. Move the pointer over one of your messages, then click the pencil (**Edit and resend**).
2. Correct the text.
3. Click **Send**, or press `Ctrl+Enter`. `Esc` cancels.

The chat restarts from that message: everything that followed it is replaced by the new answer. If you edit the very first message, the application asks for confirmation (**Edit and regenerate**). The files attached to the original message stay attached.

Next to the pencil, the bookmark (**Save**) keeps your message as a reusable prompt. See [Prompts](#prompts).

### Attaching a file

[Attaching a file from your computer with the + button](media/help/en/chat-files.webm)

1. Click **+**, at the left under the text area, then **Attach a file**.
2. Choose one or more files. Each one appears as a thumbnail above your text.
3. Write your request and send. To remove a file, hover over its thumbnail and click the cross.

You can also **drag files** from your computer and drop them on the chat.

| Type                                                | Limit                    | What the assistant receives                          |
| --------------------------------------------------- | ------------------------ | ---------------------------------------------------- |
| Text, code                                          | 100 KB                   | The content, inserted in the message                 |
| Image                                               | 15 MB                    | The image, if the model can read images              |
| PDF, Word, Excel, PowerPoint, longer text, archive… | The room of your sandbox | The place of the file, which it opens with its tools |

Ten files at most per message. A file that cannot be attached is refused with a message, without blocking the others. The old Office formats (`.doc`, `.xls`, `.ppt`) are not supported: put them directly in your sandbox.

When you send, the files of the last row are copied to your sandbox, in the `attachments` folder, and stay there as long as the chat exists. Once the message is sent, a click on their thumbnail opens them in the editor. If the tools that open them are off in the MCP panel, the application turns them on in this chat only and tells you.

### Mentioning a sandbox file with @

[Typing @ to choose a sandbox file and attach it to the message](media/help/en/chat-mention.webm)

1. Type `@` in the composer: the **Insert a file** list shows the files of your sandbox.
2. Keep typing to filter: `@plan`, `@src/`. The search covers the whole path, ignoring case.
3. Choose with `↑` and `↓`, confirm with `Enter`, or click the file. `Esc` closes the list.
4. The file appears as a thumbnail, like an attachment. A short text goes with the message; for a document or a long file, the assistant receives its place and opens it.

The files you mentioned recently come first, under **Recent**. You can mention several files in the same message; they count toward the limit of ten.

### The / commands

[Typing / to open the commands, filter them, then choose one](media/help/en/chat-commands.webm)

1. Type `/` in the composer, at the start of the message or after a space: the **Commands** menu opens.
2. Type what you are looking for. The menu finds the commands, and directly the settings pages, your skills, your prompts and your templates: `/appearance` offers the **Appearance** page.
3. Choose with `↑` and `↓`, then confirm with `Enter`, or click. `Tab` completes the command without running it, `Esc` closes the menu.

In the middle of a message, the menu only offers what has a name or a title starting with the word you type: a path such as `/var/log` stays text.

When the menu only guesses the command, from a mistyped name or a few letters in the middle of a message, the first `Enter` only writes its name or opens its list.

A command followed by an arrow opens a list, which filters the same way. `Backspace` goes back to the commands.

In a list with boxes (skills, secrets, tools), `Space` or a click ticks and the list stays open; `Enter` confirms and closes it. If you ticked nothing, `Enter` takes the highlighted row.

A message that starts with a complete command runs it when you send, even if you closed the menu. Any other text leaves as typed.

| Command     | Effect                                                                     |
| ----------- | -------------------------------------------------------------------------- |
| `/skills`   | Pins one or more skills to the next message                                |
| `/prompt`   | Inserts a saved or received prompt                                         |
| `/template` | Inserts a prompt template, after you fill in its fields                    |
| `/plan`     | Turns plan mode on or off; followed by your request, sends it in plan mode |
| `/model`    | Changes the model                                                          |
| `/effort`   | Sets the model's thinking effort                                           |
| `/secret`   | Attaches secrets to the chat, or detaches them                             |
| `/mcp`      | Chooses the tools of the chat                                              |
| `/agents`   | Turns subagents on or off (`on`, `off`), or opens their page (`open`)      |
| `/sandbox`  | Changes the network of your sandbox, restarts it, or opens its settings    |
| `/jobs`     | Lists the background tasks and stops them                                  |
| `/compact`  | Summarizes the beginning of the chat to free up space                      |
| `/new`      | Starts a new chat                                                          |
| `/export`   | Downloads the chat as Markdown, JSON, text or PDF                          |
| `/settings` | Opens the settings, on a specific page if you name it                      |
| `/memory`   | Opens the long-term memory                                                 |
| `/usage`    | Opens the tracking of your consumption                                     |
| `/routine`  | Opens your routines; followed by your goal, creates one with the assistant |
| `/help`     | Opens this help                                                            |

The menu shows only the commands available to you: `/agents` depends on what the administrator has opened, `/mcp` on the **MCP** module of your settings. A grayed-out command cannot be used at this moment and says why: `/compact` and `/export` need a chat that has already started, and several commands wait for the answer in progress to finish.

For details: [Models and providers](#models-and-providers), [Tools and the MCP panel](#tools-and-the-mcp-panel), [Subagents](#subagents), [The chat context](#the-chat-context), [When the assistant acts](#when-the-assistant-acts), [Memory](#memory), [Prompts](#prompts), [Routines](#routines), [Secrets and Git accounts](#secrets-and-git-accounts), [Skills](#skills).

### The line under an answer

Under each finished answer, a small line sums up what it cost. A token is a piece of a word: it is the unit in which the model counts text.

- **The model** that answered.
- **The duration** of the answer.
- **↓** the speed at which the model reads the chat and **↑** the speed at which it writes, in tokens per second.
- **The brain**, followed by a number and `tk`: the tokens spent on thinking.
- **cache N%**: the share of the chat that the model already had in memory, and did not have to read again.
- **The last number**: the space taken by the chat, out of the total space available to the model.

Leave the pointer on the line: a tooltip details the input (already in memory, new) and the output (thinking, answer).

### Dictating and having answers read to you

If your administrator has installed the voice engine, Settings › **Chat** › **Voice** offers:

| Setting                | Effect                                                        |
| ---------------------- | ------------------------------------------------------------- |
| **Dictation**          | A microphone button is added to the composer                  |
| **Voice reply**        | Answers are read aloud while they are written                 |
| **Read between tools** | Also reads what the assistant announces before each tool call |

**Dictating.** Click the microphone and speak normally. The text is written sentence after sentence, at each pause. It stays editable, and nothing is sent for you: you read it over, then you send. `Esc` or another click on the microphone stops the dictation, without touching what is already written.

**Listening.** **Read aloud**, under each finished answer, reads that answer even if **Voice reply** is off. A second click, or `Esc`, stops the playback. Starting to dictate also cuts the voice.

On a long task, the assistant announces its steps between two tools ("I am running the tests…"). **Read between tools** reads them: useful when you are looking elsewhere, less so when you are waiting for the answer.

> Browsers allow the microphone only on a secure connection (HTTPS). If **Dictation** is grayed out, ask your administrator.

### Getting the most out of it

- **Prepare the follow-up during the answer.** Write your next message without waiting, then send it with `Enter` when the answer is finished.
- **Correct rather than repeat.** An unclear question is better fixed with **Edit and resend** than with a second message: the chat stays short and the assistant is not influenced by its first answer.
- **Regenerate to compare.** **Regenerate the answer** gives another wording. Change the model first if you want a second opinion. See [Models and providers](#models-and-providers).
- **Cut needless thinking short** with **Answer now**, rather than stopping and starting again.
- **The + menu leads to the same functions as the commands**, with their name next to them: **Skills** (`/skills`), **Prompts** (`/prompt`), **Templates** (`/template`), **Plan mode** (`/plan`), **Compact** (`/compact`). **All commands**, at the bottom, opens their menu.
- **A command takes details.** `/settings chat` opens the **Chat** page of the settings directly; type a space after the command to see the possible values.
- **Search by name, without the command.** `/` followed by the start of a skill name pins it, `/` followed by a word of a prompt's title inserts it. A message that starts with `/` without matching anything is sent to the assistant as it is.
- **`@` followed by a piece of a path** is faster than searching the list: `@docs/` keeps only that folder.
- **Keep your good questions.** The bookmark on a message saves it; `/prompt` brings it back in any chat.
- **Choose what is displayed** (thinking, figures under the answers, density of the thread) in Settings › **Chat** › **Display**: see [Appearance](#appearance).
- **Give your instructions once** in Settings › **Chat** › **Chat**, **System prompt** field: the assistant follows them in all your chats.
- **Get back to the bottom in one click.** If you scrolled up the thread, the **Go to bottom** button takes you back to the last message.

### How it works

At each message, the assistant rereads the whole chat: this is what lets it follow the thread, and it is why a very long chat ends up slowing down, then filling up. See [The chat context](#the-chat-context); for what the thread shows when it uses tools, [When the assistant acts](#when-the-assistant-acts).

## When the assistant acts

<!-- help: tools -->

A tool is an action that the assistant can ask the application to perform: read a file, run a command, search a documentation site. With tools, it no longer just answers: it acts, then reports back. The thread shows what it does while it does it, and keeps a trace of it.

[The assistant chains two tools, then answers](media/help/en/chat-tools.webm)

### The essentials

1. Turn on the tools useful to the chat: see [Tools and the MCP panel](#tools-and-the-mcp-panel).
2. Send your request, as usual.
3. Follow the steps, under the assistant's name. Each tool call has its own line: the tool, what it works on and, while it runs, the number of the step, for example "Step 2 · read_page".
4. Read the answer, after the last step.

### Seeing what the assistant did

[Unfolding the steps and opening the detail of a tool](media/help/en/chat-tools-detail.webm)

The thread keeps everything in the order it happened: the assistant's thinking, what it wrote, its steps.

1. Steps that follow one another share one line, for example "2 steps · restoring a workstation". Click it to see them one by one.
2. Click a step. A card opens: **Parameters** shows what the assistant asked for, **Result** what the tool replied.
3. The cross closes the card.

Good to know:

- A failed step carries a red sign. Its card gives the error in place of the result.
- When you hover over an answer, the **Details** button opens the full record of the turn: tools, model, durations.
- Depending on the tools used, the answer also carries the live output of commands (the **Live terminal** setting, in Settings › **Chat** › **Chat**; when off, the output stays readable in the tool's detail), the **Changed files** list (lines added and removed, diff on click, **Download**) or the browser's captures. See [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- The line under the answer (model, duration, speed, context) is described in [The chat](#the-chat).

### Choosing how the work is presented

The **Layout** setting, in Settings › **Chat** › **Display**, changes the way a turn with tools is displayed: **Timeline** (the default), **Block**, **Log** or **Classic**. See [Appearance](#appearance).

### The assistant's task list

[The Tasks chip opens the list kept by the assistant](media/help/en/chat-task-list.webm)

For work in several steps, the assistant keeps its own task list. A **Tasks 1/4** chip then appears in the composer: one task done out of four. Each update also leaves a line in the chat; click it to see the list at that moment.

1. Click the chip. The **Session tasks** list opens; finished tasks are crossed out.
2. Click elsewhere, or the cross, to close it.

On hover, the chip shows the task in progress. It belongs to the chat, comes back after a page reload, and disappears when everything is done.

### Answering a questionnaire

[Answering the assistant's two questions and sending](media/help/en/chat-questions.webm)

When it lacks some details, the assistant can ask several questions at once. The questionnaire opens in the composer, at the end of its answer.

1. Read the question ("Question 1 of 2") and click an option. When the question says "Several choices possible.", you can tick more than one.
2. To add a detail, or for an answer that is not offered, write in the **Another answer, or a detail…** field. Your text is added to the ticked options.
3. Click **Next**. **Back** returns to the previous question.
4. On the last question, click **Send answers**. They go in a single message and the assistant carries on.

Good to know:

- From the keyboard: the digits `1` to `9` tick the option with the same number while the field is empty, `Enter` confirms, `Esc` closes.
- **Answer freely** closes the questionnaire without losing your answers. A chip, for example **Resume the questionnaire · 1 of 2**, reopens it.
- Answering a single question is enough to send.
- The questionnaire stays available in plan mode. It does not exist in a routine or for a subagent.

### Approving an action

Before it acts outside your sandbox (joining a machine of the local network, sending code to a Git server, using your computer), the assistant waits for your approval. Inside the sandbox it works freely, except to open a sensitive file, whose content goes to the model. This feature is in beta and off by default: turn it on in Settings › **Approvals**.

The request opens in the composer: what is asked for, then the exact action.

1. **Allow once** holds for this request.
2. **This chat** holds until the end of the chat.
3. **Always allow** holds in all your chats. This choice is offered only for the network, a Git push, an MCP tool, the memory or a skill.
4. **Deny**: the assistant goes on without this action. To tell it what to do instead, write in the composer, then `Enter`.

Good to know:

- From the keyboard: the digits choose in the order of the buttons while the composer is empty, `Esc` denies.
- The request waits for your answer, even after a page reload.
- The assistant often starts several actions together. Your answer only covers what the request shows: the others have their own, or go on when your rules allow them. Each step gives its state.
- The **Standard** chip of the composer chooses the mode of the chat. **Manual** asks for every action, except reading; **Standard** follows your rules; **Auto** asks only for sensitive files. It also lists what the chat already allows: the cross revokes it.
- Settings › **Approvals** sets the default mode, the rule of each area (**Ask**, **Allow** or **Deny**) and your own rules, and lists the standing approvals.
- **Local network** and **Internet** hold for commands, the browser and Git. A site you allow comes with what it loads from the internet; a link to another site asks for that one.
- To keep the assistant out of a file or folder, add a **File or folder** rule on **Deny** with its whole path, for example `/work/client`. It is closed to it, scripts included, and it has no `sudo` as long as the rule exists; your pages and your terminal keep access. If a terminal was already open, close its tab and open one again. With `*`, or on **Ask**, the rule only checks the paths the command names.
- In a Git repository, deny the whole repository, or a file that Git ignores. The Git page does not read another denied path: it shows it as changed.
- In a routine, a subagent or a resumption after a background task, nobody can answer: what would ask is refused.

### Asking for a plan before acting

[Turning on plan mode and receiving a plan](media/help/en/chat-plan-mode.webm)

Plan mode has a piece of work prepared without touching anything. The assistant can read and search, but its write tools are removed until it answers.

1. Click **+** in the composer, then **Plan mode**. Or type `/plan`.
2. The **Plan mode** chip appears in the composer.
3. Send your request. The assistant returns a plan: what it found, what it would change, in what order, and what can go wrong.
4. The mode turns itself off. The message "Plan delivered: plan mode finished, tools restored." confirms it: your next message runs with all the tools.

Good to know:

- `/plan` followed by your request turns the mode on and sends it in one go.
- To give it up, click the chip's cross or type `/plan off`. `/plan on` turns it on without the risk of turning it off by mistake.
- The mode cannot be changed while an answer is being written.
- On an empty chat, it is first armed: "Plan mode armed — the chat will start without write tools."
- In plan mode, the assistant does not delegate to a subagent and creates no image, routine or agent.

### Background tasks

[Opening the activity list and stopping the task that is running](media/help/en/chat-background-jobs.webm)

A long command (a test suite, a development server) can run as a background task in your sandbox, your isolated workspace. The assistant starts it, hands control back to you, and resumes when it ends.

1. In the answer, the line "Launching the command" records it. The task's name opens its log in the editor.
2. Above the composer, on the left, a tab sums up the activity: "1 running". Click it.
3. The activity list shows the agents and commands of the turn, and what still runs from an earlier turn: what is running first, then what has ended. The eye opens a task's log, **Stop** stops it, **Stop all** stops everything that runs.

Good to know:

- `/jobs` lists the tasks without leaving the composer: those of the chat, then those of your other chats. `Enter` on a task, then `Enter` again to confirm, stops it.
- While it waits for a task, the assistant ends its answer with "Waiting for “tests” · 0 min 02 s". When the task ends, it resumes by itself and continues the same answer.
- If the task fails, a message such as "“tests” stopped: code 1" offers **Go to message**.
- A task that you stop does not wake the assistant.
- The list's **…** button gives the counter "1 / 3", the number of tasks allowed per chat (the administrator sets this limit), and the **Do not wake me in this chat** box: the assistant is no longer restarted, the result is attached to your next message. The general setting is in Settings › **Chat** › **Chat**: **Wake me when a background task ends**.
- Deleting a chat stops its background tasks; the confirmation reminds you of it.

### Generating an image

Image generation appears only if the administrator has connected an image engine and opened it to your account.

In the chat, ask the assistant for the image: "Draw a lighthouse at sunset". A frame holds the place of the image while it is computed, then the image arrives under the answer.

Good to know:

- An image created in the chat is always square. To choose the format, the size or the number of images, create it in [the Studio](#the-studio).
- To change an image of the chat, ask the assistant (it keeps its format), or click **Edit**: it opens in the Studio.
- When you hover over an image: **Edit**, **Download**, **Delete**. A click opens the viewer; `←` and `→` move from one image to another.
- A deletion can be undone for 5 seconds.
- If the assistant does not create images, check that **By the model** is on in Settings › **Features** › **Images**.
- Only your most recent images are kept; the administrator sets the number. A removed image shows "Expired".

### The Studio

**More** › **Studio** creates, edits and keeps your images: those of the Studio, those the assistant created in the chat, and those you import from your computer.

To create an image:

1. Describe it in the bar, at the bottom of the page.
2. Set the format, the size and the number of images if needed. **Advanced options** gives, depending on the engine, **Free dimensions**, **Seed**, **Steps** and **Avoid**.
3. Click **Create** or press `Enter` (`Shift+Enter` starts a new line). The bar empties and the creation shows on the right, with its progress and **Stop**. The image then opens in the same place, at the top of the gallery.

If you open another image meanwhile, the creation stays on a line at the top of the panel; a click shows it again. If it is stopped or fails, its description goes back in the bar.

**Enhance** has the chat model rewrite your description before sending; **Prompt sent**, in the panel on the right, shows the text it wrote. **Recent** brings back one of your latest prompts. **Reuse**, on an image, puts its prompt and format back in the bar. Your settings are kept from one time to the next.

To create a video, if the administrator has connected a video engine:

1. Choose **Video** in the bar, or click **Animate** on an image: the video then starts from that image and keeps its format.
2. Describe the video, or the movement of the start image. Set the size and the **Duration**.
3. Click **Create**. The computation takes a minute or more: it goes on if you close the page, and the Studio finds it again when you come back.

One video is computed at a time per account. Meanwhile, you can create images.

To find an image or a video:

1. **All** shows every image, **This chat** those of the open chat.
2. Click an image: the panel on the right shows it, with its description, its details and its versions.
3. **Edit** opens the editing space.

**Import**, or dropping files on the page, adds PNG, JPEG or WebP images. The **⋯** button of an image gives the same actions without opening it.

In the editing space, the tools are on the left and their settings on the right:

| Tool            | What it does                                       |
| --------------- | -------------------------------------------------- |
| **Crop**        | Keeps part of the image, freely or in a format     |
| **Rotate**      | Quarter turns, mirror, straightening               |
| **Adjust**      | Brightness, contrast, saturation                   |
| **Size**        | Makes the image smaller                            |
| **Instruction** | The engine changes the image from your description |
| **Zone**        | The engine redraws only the part you select        |

To change one element with **Zone**:

1. Select the element with **Rectangle**, **Lasso** or **Brush**; **Eraser** removes part of the selection.
2. Describe what you want under **Instead**, choose the number of variants, then click **Create**.
3. Choose a variant, then **Keep**: it becomes a version of the image.

Good to know:

- The original never changes. **Save a version** and **Keep** each add a version, listed in the panel under **Versions**.
- Select the whole element and a little around it: what is outside the zone is not redrawn.
- **Instruction** and **Zone** appear only if the image engine can do it.
- **Enhance** has the chat model rewrite the instruction, knowing the earlier requests on this image. **Instruction used** shows the text sent to the engine.
- An edit by the engine starts from a saved image: your retouches are first saved as a version, after your agreement.
- A variant that you do not keep is deleted.
- Deleting an original also deletes its versions; the confirmation window says how many.
- Versions count among the images kept. Beyond the limit, the oldest original goes with its versions.
- `Ctrl+Z` undoes, `Ctrl+Shift+Z` redoes, **Compare** shows the starting image.

### Charts

[A chart in the answer, switched from bars to a line](media/help/en/chat-chart.webm)

With the **Charts** category turned on for the chat, the assistant draws a chart from the figures you give it, or that it found. The chart is displayed in the answer.

1. Ask for a chart by giving the values, for example "Chart the sales: July 120, August 98, September 143".
2. On a bar chart, change its shape with **Bars**, **Line** or **Area**.
3. **Table** shows the data, **PNG** downloads the image, **Enlarge** opens it full size (`Esc` to return).

The assistant chooses among about thirty types: bars, lines, pies, funnels, Gantt charts, indicators, tables.

### Getting the most out of it

- For delicate work, ask for a plan first: type `/plan`, then your request. Read it over, then answer "go ahead": that message runs with all the tools.
- `/jobs` followed by a few letters finds a background task, even one started from another chat.
- To see each step on its own line, terminal style, switch the **Layout** to **Log**.
- When an answer took a long time, **Details** shows where the time went.
- If a long piece of work stops on "Turn budget reached", click **Resume** in the banner; for next time, raise **Tool rounds** (model menu › **Generation settings…**). The same button follows other stops, such as "Time budget reached".
- Work that requires a lot of reading can be handed to a subagent: your chat receives only its report. See [Subagents](#subagents).

### How it works

A turn is everything the assistant does between your message and its final answer:

1. The application sends the model your message and the list of active tools.
2. The model asks for a tool. The application runs it, in your sandbox for files and commands, and sends the result back.
3. The model starts again as long as something is missing, then writes its answer.

Each round trip is a step. This is what makes "read this file, change it, run the tests, fix the errors" possible in a single request. A turn has a limit, 200 steps by default.

A few tools cannot be ticked: the task list comes with any active tool, the questionnaire is always there, and delegation is added when subagents are turned on.

## The chat context

<!-- help: context -->

At each message, the assistant rereads the whole chat. It can read only a limited amount of it: its context window. A gauge tells you where you stand, and compaction frees up space when the window fills up.

[The gauge is red: Compact summarizes the older history](media/help/en/chat-context.webm)

### The essentials

1. Look at the gauge in the composer, next to the **+** button. "29.8 k/32.8 k" reads: 29,800 tokens used out of a window of 32,800. A token is a piece of a word, the unit in which the model counts text.
2. When it turns red, the **Context almost full** banner appears above the composer.
3. Click **Compact**. The thread shows "Compacting…" and the time elapsed.
4. At the end, the line "Compacted" confirms it. Carry on writing as usual.

### Reading the gauge

- It appears after the first answer of the chat, and comes back when you reopen it.
- Its color follows the filling: green, then the accent color from 65%, amber from 75%, red from 90% (**Tokens** form; the other forms turn amber, with a warning sign, at 80%).
- The same measurement appears under each answer: it is the context at the time of that answer.
- While an answer is being written, it becomes for example "42 + 26 / 32.8 k": what was sent, plus what the assistant has already written, thinking included.
- On hover, it gives the exact figures and the percentage.
- Its form (tokens, block, percentage or ring) is chosen in Settings › **Chat** › **Display**, **Context** setting: see [Appearance](#appearance).
- The assistant's thinking also counts in the window. Its display is set in [Appearance](#appearance), its level in [Models and providers](#models-and-providers).

### Compacting the chat

Compaction has the model summarize the older exchanges. The summary takes their place in what is sent to it; the latest exchanges stay word for word. Your thread does not change: you can still reread everything.

Three ways to start it:

- the **Compact** button of the **Context almost full** banner, which appears at 90%;
- the `/compact` command, at any time;
- the **+** button of the composer, then **Compact**.

What happens next:

- The line "Compacted · ≈ 327 tokens" gives the size of the history once summarized, and the time. **Summary** unfolds it.
- The banner disappears. So does the gauge, until the next answer: the old measurement is no longer valid.

Good to know:

- Compaction needs a chat that has already started, and no answer in progress. Otherwise **Compact** is grayed out.
- On a chat of a few exchanges, it does nothing: there is nothing to summarize.
- The banner also offers **New chat**. For a new subject, starting from an empty chat is often simpler.

### Letting the application compact by itself

By default, nothing is compacted without you. To automate it, open Settings › **Assistant** › **Compaction**:

- **Automatic compaction**: the assistant summarizes the older turns when the threshold is reached.
- **Threshold**: **Auto** (when the model's window is full), **Percentage** (a share of the window, from 30 to 95%) or **Tokens** (a number of context tokens).
- **Max compactions**: **Auto** (limit set by the administrator), **Number** (per chat) or **Unlimited**.

Once the limit is reached, the oldest turns are removed from the context instead of being summarized. The note "Compaction limit reached" says so above the composer. The `/compact` command stays available in all cases.

### Getting the most out of it

- Compact before starting a big piece of work rather than in the middle of it: type `/compact` as soon as the gauge turns amber.
- After a compaction, open the **Summary**. If an important point is missing, say it again in your next message.
- Switch chats when you switch subjects: a less full window leaves more room for files and tool results.
- For a search that requires reading a lot, turn on subagents: the reading fills the agent's context, not yours. See [Subagents](#subagents).
- The model menu, then **Generation settings…**, shows the size of the window and the space kept for the answer. **Adjust**, there, leads to the compaction threshold.
- The **Percentage** and **Ring** forms of the gauge take less room in the composer.

### How it works

At each turn, the model rereads the assistant's instructions, your memory and your skills, the description of the active tools, the whole history (tool results included) and your new message. All of it must fit in the context window, whose size depends on the chosen model. When it fills, the older turns are summarized (compaction); as a last resort, the oldest messages are removed.

## Managing chats

<!-- help: chats -->

Each exchange with the assistant is a chat, kept in the sidebar. You can find it again, rename it, archive it, export it or delete it.

### The essentials

1. Click **New chat**, at the top of the sidebar, or press `Ctrl+Shift+O`.
2. Send your first message. The chat is saved and gets a title, written by the model.
3. To come back to it, click its title under **Chats**. The most recent ones come first.
4. To act on a chat, right-click its title. For the open chat, the **Chat** menu (the three dots at the top right of the thread) does the same. Both offer **Rename…**, **Search**, **Export**, **Archive** and **Delete**.

A feather to the right of a title shows that an answer is being written in that chat.

### Finding a chat

[Searching for a chat by its title and opening it](media/help/en/chats-search.webm)

1. Click the **Search chats** magnifying glass, to the right of **Chats**.
2. Type one or more words. The chats that have them in their title come first; then those that have them in their messages, with the text around.
3. Click a chat to open it: it goes to the words found in its messages. `Esc`, or the field's cross, closes the search.

The search reads the titles, the messages and the names of the attached files, in all your chats, archives included. It ignores case and accents, and keeps the chats that have every word. A box in front of a title marks an archived chat.

### Searching within a chat

[Searching for a word in the open chat](media/help/en/chats-find-in-thread.webm)

1. Open the **Chat** menu, then click **Search**.
2. Type the word in the **Search in the chat** field. It is highlighted in the messages that contain it; the other messages fade. A counter shows "2 results".
3. `Enter` goes to the next result, `Shift+Enter` to the previous one. `Esc` closes the search.

From the right-click menu on another chat, **Search** opens it and shows the field. The search closes when you change chat.

### Renaming

[Renaming the chat with a double-click on its title](media/help/en/chats-rename.webm)

1. Double-click the title, at the top of the thread.
2. Type the new name.
3. `Enter` confirms, `Esc` cancels.

**Rename…** in the menu opens the **Rename the chat** window: type the name, then **Confirm**. In the sidebar, `F2` does the same for the chat selected with the keyboard.

### Archiving

Archiving removes a chat from the list without deleting it.

1. In the chat menu, click **Archive**. It leaves the list at once, without confirmation.
2. A message, for example "“Training budget 2027” archived", offers **Undo** for a few seconds.

Archives are found in Settings › **Tools and data** › **Archives**. **Restore** puts a chat back in the list, **Delete** deletes it permanently. **Select** lets you tick several, then restore or delete them together.

The search in the sidebar also finds the archives. **Restore**, in the menu of the chat, puts it back in the list; a message sent in it does the same.

### Deleting

[Deleting a chat with a right-click](media/help/en/chats-delete.webm)

1. Right-click the chat, then click **Delete**.
2. Confirm the question "Delete the chat?" with **Delete**.
3. The message "Chat deleted" offers **Undo** for 5 seconds. After that, the deletion is permanent.

The documents attached to the chat are erased from your sandbox with it, even if the assistant changed them. To keep one, first move it to another folder, from the editor. An archived chat keeps its own.

If background tasks are running for this chat, the confirmation warns you that they will be stopped.

### Acting on several chats

[Ticking three chats and archiving them](media/help/en/chats-select.webm)

1. Click **Select**, next to the magnifying glass. A box appears in front of each title.
2. Tick the chats. The sidebar shows "3 selected".
3. At the bottom of the sidebar, click **Archive** or **Delete**.

Good to know:

- Bulk archiving can be undone from the message "3 chats archived", with **Undo**.
- Bulk deletion asks for confirmation: "This action cannot be undone."
- The **End selection** cross leaves the mode without doing anything.
- To erase everything at once: Settings › **Chat** › **Chat**, **Clear chats**, then **Clear**. All active chats are deleted; the archives are kept.

### Exporting

[Opening the Chat menu and choosing an export format](media/help/en/chats-export.webm)

1. Open the **Chat** menu, then click **Export**. Or type `/export` in the composer.
2. Choose **Markdown**, **JSON**, **Plain text** or **PDF**.

The first three formats download a file. **PDF** opens a printable version in a new tab and starts printing: choose to save as PDF in your browser's print window.

### The limit of active chats

The administrator sets how many chats stay active, 100 by default. Beyond it, the ones used longest ago are archived. Nothing is deleted: Settings › **Tools and data** › **Archives** lists them, and **Restore** brings one back.

### Getting the most out of it

- The right-click on a title gives its menu: no need to open the chat to rename, archive or delete it.
- To find a chat, type two words you remember from it, in any order: `budget training` is more precise than `budget`.
- Export as **Markdown** to take the exchange into a document, as **JSON** to also keep the measurements of each answer.
- If a chat shows "This chat no longer exists.", it was deleted from another tab or another computer. The list updates by itself.
- The same chat open in two tabs, or on two computers, stays up to date on both sides. If you write while the other one moves on, your message is not sent: it comes back to the input area, under the chat brought up to date.

## Projects

<!-- help: projects -->

A project keeps chats together and gives them the same instructions, a memory and a folder. This feature is in beta.

1. In the sidebar, click **Projects**, then **New project**.
2. In the window of the project, open **Instructions**, write what the assistant must follow in every chat of the project, then click **Save**. The name is edited at the top.
3. On the card of the project, click **+**: the chat starts in the project. **Last chat** opens the most recent one.

Good to know:

- Right-click a card for its actions: **New chat**, **Open in the editor**, **Edit**, **Delete**.
- **Memory** section: what the assistant remembers for this project, filed in folders: **Decisions**, **Rules**, **Architecture**, **Environment**, **Procedures**, **Incidents**, **Domain**. Open a folder to read its notes or add one. To add a folder, edit a note and write `Folder / Title` on its first line; the assistant sees the notes marked **Important** first. You can correct or erase it. Nothing passes to another project; your personal preferences apply everywhere. Long-term memory must be on in the settings.
- **Folder** section: the sandbox folder where the assistant works, existing or new. It reads its `AGENTS.md` when there is one. If the folder disappears from the sandbox, the assistant is told with your next message. You open it in the editor or the terminal from there.
- To file an existing chat, open its menu, then **Move to**.
- Under an empty chat, the **Project** chip picks the project before the first message.
- **New chat** starts without a project, even from a chat of a project. Only the button of a project starts it in the project.
- The chats of a project do not count in the limit of active chats: they are not archived automatically. Out of the project, they count again.
- When you delete a project, its instructions and its memory are erased, its files are kept, and you choose to keep its chats or delete them. Archived ones are kept.

## Subagents

<!-- help: agents -->

On a large piece of work, the assistant can hand part of the mission to a subagent. The subagent works on its own side, with its own tools and its own context, then returns a report. Your chat receives a few paragraphs of conclusions, not the dozens of files that had to be read.

### The essentials

[Turning on subagents from the Agents page](media/help/en/agents-turn-on.webm)

1. In the sidebar, click **More**, then **Agents**.
2. Turn on the **Subagents** switch, at the top right. The label changes from "Off" to "On".
3. Go back to the chat and make your request. The assistant decides by itself whether to delegate; you can also ask it to.

Subagents are off by default. If **Agents** does not appear in **More**, or if the switch says "Turned off by your administrator", ask your administrator.

### Following and stopping an agent

[Opening the window of an agent at work, then reading its report](media/help/en/agents-follow.webm)

Each delegation adds a line in the answer: "Launching 2 agents: explore · verify". Live follow-up happens in the activity list, above the composer: one line per agent, with its current step, its context in tokens and its progress.

1. While the agent works, open the list with the tab on the left, then click the eye on its line, **View the run**.
2. The agent's window shows **Instruction received**, what the assistant asked of it, and **Run**, its steps live.
3. At the end, it adds **Summary** (status, number of tool calls, duration) and **Handed back to the assistant**, its report. **Copy** copies it.
4. Close the window. The agent's line now carries its summary, and the assistant answers from the report. Later, its name, in the answer's line, opens its window again.

Good to know:

- To stop an agent, click **Stop** on its line of the list, or in its window. Only this agent stops: the assistant carries on.
- Its window details the modified files, the commits and the budget warnings.
- The status comes from the agent's report, corrected by what the application observes: "done", "partial", "blocked", "unknown status", "budget exhausted", "timed out", "unavailable", "error" or "canceled".
- The green check mark is shown only for an agent that is "done". A `verify` agent whose tests fail did finish its work, but carries "verification failed".
- After the end, the eye stays on the line when the agent has a run to show.
- Review the work of an agent that writes before considering it done: the diff, or a `verify` agent.

### The Agents page

The page shows agents as cards. Under **Built-in**, five agents are ready to use:

- `explore`: look around, read-only. It locates, reads, judges, goes back through the Git history.
- `implement`: write the change in the sandbox and check it, without committing.
- `verify`: run the tests and commands, diagnose failures, change nothing.
- `web`: search the web by driving a real browser, read-only.
- `pr`: branch and commit work already in place, then prepare the merge request.

On each card:

- the **Active** switch removes the agent from, or puts it back among, those the assistant can choose;
- a strip shows what it can do: **Read**, **Edit**, **Terminal**, **Git**, **Web**;
- its budget is given in tool calls, for example "60 calls", followed by "thinking" if it thinks before acting.

The description of the shipped agents is in English: it is the text the assistant reads to choose. A click on a card opens the agent. You can edit a shipped agent: **Reset** then restores the original version, **Duplicate** makes it a personal agent.

### Creating a personal agent

1. Under **Personal**, click **New agent**. You can have up to 30.
2. **General** tab: the **Name** (lowercase letters, digits, `-` and `_`, 32 characters at most), the **Description** (one line, in English, read by the assistant to choose this agent) and the **Budget** in tool calls. Left empty, the budget takes the default value.
3. **Tools** tab: the tool **Categories**, and the **MCP servers** the agent connects to, even if they are not active in the chat.
4. **Permissions** tab: **Files**, **Thinking** and, for an agent that has web tools, **Browser**. A line under each choice says what it changes.
5. **Instructions** tab: the text read by the agent, in English. **Template** inserts the structure of the shipped agents.
6. Click **Save**. The agent exists only for your account.

You can also have it written for you. Click **Assistant**, at the top of the page, or the **Create with the assistant** card as long as you have no personal agent. Give a name and the mission. The assistant asks two rounds of questions at most, writes the agent, shows it to you, then saves it after your agreement. The agent is created turned off: read it over, then turn it on from the page (**Open in Agents** button under the result).

### An agent's permissions

- **Files**: **Write** or **Read-only**. Read-only, the agent only reads and searches: nothing is changed, and the terminal is taken away from it. `explore` and `web` are shipped this way; `web` keeps its browser. The note "Enforced by your administrator" marks a choice you cannot change.
- **Thinking**: **Like the chat**, **On** or **Off**. It has no effect if the model cannot think.
- **Browser**: in **Private session**, the agent browses in an empty session, without your sign-ins, closed at the end of its mission. With **My web session**, it uses your signed-in session and acts on sites as you. The administrator can forbid this second choice.

Two precautions:

- On an external MCP server, a read-only agent can call only the tools that this server declares read-only. It is refused the others.
- No agent publishes with the application's Git tool: `pr` prepares the branch and the commit, then the assistant pushes, in the chat, where you can see it. This rule does not cover an external MCP server that can publish: attach to an agent only the servers you are willing to let it use on its own.

### The limits

- A subagent cannot delegate, has no task list, does not start background tasks and does not ask you questions.
- It starts without knowing anything of the chat: the assistant writes it a complete instruction.
- A turn launches 12 agents at most by default. At the limit, the assistant finishes with what its agents reported, or asks you how to continue.
- A mission lasts one hour at most by default. At the deadline, the agent stops and returns a partial report, which the assistant can pick up again.
- Agents launched by the same message start together. When another agent was writing at the same time, its window says so: some modified files may be its own.
- The assistant delegates neither in plan mode nor in a routine.
- The administrator sets these limits and can turn off subagents for everyone.

### Background agents

For a long mission it does not need right away, the assistant can launch an agent in the background. Its line in the activity list then carries "in background". The assistant hands control back to you. The report arrives later: it joins the work in progress, or restarts the chat if the assistant had finished.

- The answer's stop button does not stop it. Use **Stop** on its line of the activity list, or in its window.
- The **Do not wake me in this chat** setting applies to it as well. See [When the assistant acts](#when-the-assistant-acts).

### Getting the most out of it

- `/agents on` and `/agents off` turn subagents on and off without leaving the chat; `/agents open` opens the page.
- Name the agent in your request when you know which one fits: "launch an `explore` agent to find where the balance is computed".
- Open the eye during the work rather than after: you see the current step and can stop an agent heading in the wrong direction, without losing the rest of the turn.
- Turn off the **Active** switch of the agents you do not want chosen, for example `web` or `pr`.
- An agent that ends on "budget exhausted" ran out of tool calls: raise its **Budget** in the **General** tab.
- A personal agent connected to an MCP server makes a good librarian: it searches your wiki or your ticket tool and reports only the answer. Leave it on **Write** if the server's tools do not declare themselves read-only.
- After an `implement` agent, ask for a `verify` agent: it runs the tests without changing anything.
- If you stop the answer while an agent is working, **Continue** lets the assistant pick it up where it was.

## Tools and the MCP panel

<!-- help: mcp -->

Tools let the assistant act instead of only writing: read a file, run a command, open a web page. The **MCP** panel sets which tools it has in the current chat. The panel is named after the protocol that connects the assistant to its tools (_Model Context Protocol_).

[Open the MCP panel, turn on two categories, then remove one specific tool](media/help/en/mcp-categories.webm)

### The essentials

1. Click **MCP** in the sidebar. The panel opens to the right of the chat.
2. Under **Built-in**, turn on the switch of each category your request needs.
3. Write your message. The assistant chooses for itself which of the active tools to call.
4. Each call appears in its reply, with its parameters and its result: see [When the assistant acts](#when-the-assistant-acts).

The switches belong to each chat and are saved with it. Reopening yesterday's chat restores the tools that were active. A new chat starts with the categories your administrator chose as defaults.

### The tool categories

Turning on a category gives the assistant all of its tools.

| Category             | What the assistant can do                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Files**            | Read, write and edit the files in your sandbox, list them, move them, browse the structure of a codebase       |
| **Terminal**         | Run commands in your sandbox, including long tasks in the background                                           |
| **Git**              | Clone a repository, check its status, create a branch, commit, push and open a merge request                   |
| **Browser**          | Drive a browser: open a page, click, fill in a form, check a result                                            |
| **Screen control**   | Observe and drive a machine connected to the application                                                       |
| **Charts**           | Produce charts and tables from data                                                                            |
| **Office documents** | Create, read and edit Word documents, PowerPoint decks and Excel workbooks, export them to PDF, read PDF files |

The list depends on the installation. If a category is missing, or if the panel says "No tool category is active right now.", ask your administrator.

A few tools have no switch in the panel:

- the task list the assistant keeps during long work (the **Session tasks** chip, in the composer);
- delegation to [subagents](#subagents), if you have turned them on;
- [skills](#skills), always available;
- memory, which is set in Settings › **Memory** (see [Memory](#memory)).

### Choosing the tools of a category

You can keep a category while removing some of its tools.

1. Click the chevron to the left of its switch (**Choose tools**): the list of its tools unfolds.
2. Clear the ones the assistant must not use. A counter, for example `5/6`, appears next to the chevron.
3. **All** ticks them all, or clears them all and turns the category off. The information icon at the end of the line opens the **Tool details**.

In a category that is off, ticking a tool turns it on with that tool only.

### External servers

An external MCP server brings the tools of another service: a software forge, a wiki, an internal database. The **External** section of the panel lists the ones you chose to display and those your administrator offers to everyone. Each one is turned on with its switch, like a category, for the current chat.

[Show a server published by the administrator in the panel, then turn it on](media/help/en/mcp-external-server.webm)

#### Using a server published by the administrator

1. In the **External** section, click **+** (**Manage or add a server**). The **MCP servers** window opens.
2. On the left, under **Shared**, click the server.
3. Turn on **Show in the MCP panel**, then close the window.
4. The server now appears under **External**. Turn on its switch in each chat where you need it.

Its credentials are managed by the administrator: you have nothing to enter.

#### Adding your own server

1. In the **MCP servers** window, click **New server**.
2. If your service appears on the **Start from a template** line (**Jenkins**, **Wiki.js**), click it: the fields are filled in for you.
3. Paste the **Address** given by the service. The type, HTTP or SSE, is read from it; a link next to it switches to the other one. A **Name** is suggested from the address; you can change it.
4. Choose the **Authentication**:
   - **None**;
   - **Token (Bearer)**: the token alone, without the word "Bearer";
   - **Username and password**;
   - **API key in a header**: the name of the header and its value;
   - **Full Authorization header**: the complete value of the header.
5. If the service asks for other headers, add them with **+ Header**.
6. Click **Test**. The application queries the server without saving anything, then shows the number of tools found or the error.
7. Click **Add**. The server appears under **My servers** and in the **External** section of the panel.

Good to know:

- The secrets you enter are stored encrypted by the application and are never shown again. When you reopen the server, the fields say "unchanged": leave them empty to keep the value, or type it again to replace it.
- An internal address (the server's own machine, the company's private network) is refused to an ordinary account: "MCP server address refused". These servers must be published by an administrator. Ask them to do it, then follow the steps of the previous section.
- To edit a server, choose it on the left, change its fields, then **Save**. If you close before saving, the **Unsaved changes** banner offers **Discard** or **Save**.
- **Delete** asks for a second click on the same button to confirm.

### Getting the most out of it

- Less is often better. Each active category adds the description of its tools to what the assistant has to read. For a pure writing question, turning everything off makes the answer faster and more direct.
- To let the assistant read without changing anything, keep **Files** and clear `write_file`, `edit_file` and `manage_files` in its tool list.
- The settings follow the chat. Keep one "read-only" chat to explore a project and another, with **Terminal** and **Git**, to change it.
- **Screen control**: once the category is on, the **Target** list chooses the machine to drive.
- `/mcp`, in the composer, ticks or clears a category or a server without opening the panel.
- In the **MCP servers** window, the **Search** field filters the list, and the `↑` and `↓` arrows move from one server to the next.
- Turning off **Show in the MCP panel** removes a server from the panel without deleting it.
- A [routine](#routines) chooses its own tools, in its **Model and tools** tab: the tools of your chats do not apply to it.
- To remove all tools at once, turn off **MCP** in Settings › **Features** › **Modules**. The assistant can then only write, only memory remains, and the **MCP** entry leaves the sidebar.
- The **MCP** panel and the [generation settings](#models-and-providers) panel take the same place: opening one closes the other.

### Using your tools from another application

If the administrator allows it, a code editor, a command-line assistant or a script can use the same tools as your chats. Each call runs in your sandbox, under your account.

1. Open Settings › **Secrets** › **MCP tokens**, then click **New token**.
2. Give it a **Name**, tick the **Tool families** to hand over, set the **Validity period**, then click **Create**. The browser and screen control are never ticked by default.
3. Copy the token right away: it is shown only once.
4. Copy the configuration block offered for your client. The **MCP**, **VS Code** and **opencode** tabs are for clients that speak MCP. The **OpenAPI** and **curl** tabs are for platforms and scripts that do not.

An MCP client that handles authorization itself does not need a token. On its first connection, it opens the **Allow access to your tools** page: tick the families, then **Allow**. These accesses are removed under **Authorized apps**, with **Remove access**.

On each token, **Regenerate** replaces its value and **Revoke** cuts it off; **Revoke all** cuts off all your tokens. If the tab says that tool tokens are turned off, ask your administrator.

### How it works

The file, terminal and Git tools work in your sandbox, not on the server or in another user's space: see [The sandbox and the code editor](#the-sandbox-and-the-code-editor). What happens during a turn with tools is described in [When the assistant acts](#when-the-assistant-acts).

## The sandbox and the code editor

<!-- help: editor -->

The sandbox is your private workspace on the server: the assistant writes, runs and tests code there without touching your computer. The code editor gives you access to it, next to the chat: files, tabs, Git, preview and snapshots.

[Open the sandbox, unfold a folder and open a file](media/help/en/editor-open.webm)

### The essentials

1. Click **Sandbox** in the sidebar. The editor opens to the right of the chat.
2. In the explorer, click a folder to unfold it, then a file to open it in a tab.
3. Edit the file, then save with `Ctrl+S`.
4. Click **Sandbox** again, or **Close** at the top right of the editor, to close the panel.

Drag the left edge of the editor to widen it; **Full screen** gives it the whole window, and `Esc` leaves it. When the editor is narrow, the explorer sits over the code and folds as soon as a file opens: the **File explorer** button, at the top left, or `Ctrl+B` brings it back. If the **Sandbox** entry is missing from the sidebar, turn on **Sandbox** in Settings › **Features** › **Modules**.

### The file explorer

At the top, three icons switch views: **Files**, **Git** (with the number of modified files) and **History**.

- **New file** creates a file. The **File actions** menu ("⋯") gathers **New folder**, **Import files**, **Import a folder**, **Hidden files**, **Locate the open file**, **Collapse all** and **Refresh**.
- Right-clicking a file or a folder offers **New file**, **New folder**, **Terminal here**, **Rename**, **Duplicate**, **Copy path**, **Download** and **Delete**; for a file, **Attach to chat** adds it to your next message.
- Drag a file onto a folder to move it. Drag files or whole folders from your computer to import them, even large ones: a bar shows the progress and lets you cancel.
- The **Search** field looks for text in all the files. **Content** and **Name** switch the mode; `Aa` matches case, `.*` accepts a regular expression, a filter (`*.py`) limits the search.
- In a Git repository, a letter follows each touched file: `M` modified, `U` untracked, `A` added, `D` deleted, `C` in conflict. A dot marks the folders that contain changes.
- When a disk quota applies, the gauge at the top right of the editor shows the share used.

### Editing and saving

[Edit a file then save it from the editor menu](media/help/en/editor-edit.webm)

1. Type in the code. A dot appears on the tab and the status bar, at the bottom, shows **unsaved**.
2. Save with `Ctrl+S`, or from the **More actions** menu ("⋯", at the top right) › **Save**.
3. The dot disappears and the status bar shows **saved**.

**Save all** (`Ctrl+Alt+S`) saves all the modified tabs; closing a modified tab first asks whether to save it. The code is colored according to the file extension, for more than thirty languages, including Robot Framework. The status bar also shows the Git branch, the cursor position, the file's errors and warnings (click to list them), the language, the indentation, the encoding and the line endings (click `LF` or `CRLF` to convert).

### Finding a file and managing tabs

[Find a file from a few letters of its name with Ctrl+P](media/help/en/editor-quick-open.webm)

1. Press `Ctrl+P`.
2. Type a few letters of the name. With no input, recent files come first.
3. Choose with the arrows and `Enter`, or click. The file opens in a new tab.

Right-clicking a tab offers **Close**, **Close others**, **Close to the right**, **Close all**, **Open on the right (split view)**, **Copy path**, **Locate**, **Pin**, **Attach to chat** and **Save all**. Drag a tab to move it. When the tabs overflow, a "+N" button lists them.

### Comparing and going back

- The **Versions** button, at the end of the file path, compares the tab with **Saved version**, **Last commit** or **Original** (the file at the start of your session). The differences are shown in color; click the same choice again to return to the code.
- The **History** view of the explorer lists the files modified since you signed in, by you or by the assistant. Unfold a file: each version can be compared with the tab or restored into it.
- When the assistant writes a file, the editor opens it and briefly tints the modified lines; the **Auto-open** and **Edit highlighting** settings, in Settings › **Features** › **Code editor**, turn either one off. If it rewrites a file that you are editing, a banner says so: your changes are kept, **Compare** shows them and **Restore** takes them back.
- If an open file changes on disk, after a terminal command for example, a banner offers **Compare**, **Reload** or **Overwrite**.

### The AI actions

[Have a passage of code explained, then accept the proposal](media/help/en/editor-ai.webm)

1. Select the lines concerned, then right-click inside the selection.
2. Under **AI actions**, choose **Explain this code**, **Comment (AI)**, **Refactor**, **Look for bugs**, **Optimize**, **Add docstring** or **Generate tests**.
3. The proposal is shown as a comparison with your code. Click **Accept** to apply it, or **Reject**. An accepted proposal modifies the tab: save afterwards.

- **Explain this code** and **Look for bugs** add a comment, **Generate tests** adds the tests under the selection; the other actions rewrite the selection.
- **Complete here** (`Alt+\`) writes the continuation of the code at the cursor, with no selection, taking into account what comes before and after.
- **Ask the chat** copies the selection into the chat's input field, with the file path and the line numbers: all that is left is to ask your question.
- The same menu gives **Run the file**, **Comment / uncomment**, **Format document**, **Go to definition**, **Find references** and **Rename symbol**.

These actions need a model that can complete code. If a message says that completion is unavailable, ask your administrator.

### The preview

[Show an HTML page next to the code and watch it follow your typing](media/help/en/editor-preview.webm)

The web page preview is turned on once, in Settings › **Features** › **Code editor** › **Preview**.

1. Open an HTML file, then **More actions** › **Preview beside**. The page appears to the right of the code.
2. Click **Live**: the page is saved and reloaded while you type. Without **Live**, it reloads each time you save.

The preview bar lets you change file, reload, open the page in a browser tab and close. The **Web** button, at the top of the editor, shows the preview alone, at full width.

To see an application running in your sandbox, switch the source from **File** to **Server** and enter its address: `localhost:8080`, a bare port (`8080`) or a full address (`http://localhost:5173/app`).

- The servers already running are listed above the page: pick one to show it. If yours is not started yet, the page appears as soon as it answers.
- The buttons on the right change the width (full, tablet, phone) and open the page in a browser tab.
- It works with every network profile. With a restricted one, the page loads only what your sandbox may reach.
- The page is yours alone: its address shows nothing to another account, and stops with your session.
- Your pages reach their own server as they are written (`/api/…` or `http://localhost:5173/api/…`). Another port of the sandbox is out of their reach: have your development server pass these requests on (its _proxy_ setting).
- A page of another site does not open inside the preview: the preview gives its link. Service workers, shared workers, IndexedDB and text editors that write into an empty frame do not work there.
- In Safari, an application that chooses its page from the address (Vue Router, React Router) may stay on an empty page: use Chrome, Edge or Firefox.

[Show the rendering of a Markdown file next to its text](media/help/en/editor-markdown-preview.webm)

For a Markdown or SVG file, **More actions** › **Markdown preview** (or **SVG preview**) shows the rendering next to the text, with no prior setting. The rendering follows your changes.

### Git

[Open the Git view and show a file's changes](media/help/en/editor-git.webm)

1. Click the **Git** icon of the explorer, or the branch name in the status bar.
2. The view lists the **Staged**, **Modified** and **Untracked** files, with the lines added and removed.
3. Click a modified file: its changes since the last commit are shown in color.

[Stage the files, have the message proposed and confirm the commit](media/help/en/editor-git-commit.webm)

To record your changes in the repository's history:

1. Click **Stage all**, or the "+" of a file to stage only that one.
2. Write the message in **Commit message**, or click the spark in the field: the assistant proposes it from the staged changes.
3. Click **Commit**. `Ctrl+Enter` in the message does the same.

| Need                      | In the Git view                                                                                                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Repository and branch** | Two menus at the top: change repository; change branch (**Local**, **Remote**) or create one (**New branch**)                                                                                                                     |
| **Synchronize**           | **Refresh**, **Pull**, **Push**; under "⋯": **Fetch**, **Pull (rebase)**, **Push (force)**, **Remote**                                                                                                                            |
| **Merge**                 | **Merge** of a local or remote branch, with a preview before merging, and **Rebase**; in case of conflict, see below the table                                                                                                    |
| **Set aside**             | **Stash** then **Stash pop**                                                                                                                                                                                                      |
| **History**               | "⋯" › **History**: click a commit to see its files, then a file to compare it                                                                                                                                                     |
| **Repair**                | **Undo last commit** adds a commit that cancels it; **Restore**, on a commit in the history, brings the repository back to it through a new commit; if you have uncommitted changes, it offers to save them under a Git tag first |
| **Undo**                  | The arrow on a modified file discards its changes, after confirmation                                                                                                                                                             |

When a merge, a rebase, a pull or a stash stops on conflicts, the view says so (**Merge in progress**) and lists the files to resolve:

- **Keep** takes the version of the current branch, **Take** the incoming one. You can also edit the file, then click its "✓".
- Once every file is resolved with **Keep** or **Take**, the operation finishes by itself. After editing by hand, click **Continue**.
- **Abort** goes back to the state before the operation. Your changes to other files are kept, and a stash stays available. A rebase cannot keep them: if there are any, aborting is refused and names them.

Exchanges with the Git server go through your Git accounts: no credential is written in the sandbox, and a private repository is cloned without typing anything. Without an account, **Push**, **Pull** and **Fetch** ask for your credentials when the server requires them, and keep them until the end of the session. See [Secrets and Git accounts](#secrets-and-git-accounts).

#### Adding a repository

[Add a repository by choosing it from a Git account's list](media/help/en/editor-add-repository.webm)

1. In the **Git** view, click **Add a repository**. If a repository already exists, click its name, then **Add a repository**.
2. Choose a way:
   - **My repositories**: the repositories of one of your Git accounts, within what it applies to. Choose the **Account** if you have several, then a repository. The tab appears only if an account can list its repositories.
   - **From a URL**: paste an `http(s)` clone URL. An SSH URL is refused, with the reason.
   - **New repository**: an empty repository, created in the folder you name; with no name, at the root of your workspace.
3. Check the summary: **Repository**, as it was read, **Access**, the account that will be used, and **Folder**, by default the repository name.
4. Click **Clone**, or **Initialize** for a new repository.

- The account chosen is the most specific one that covers the repository; the window says when none fits or when its token needs checking.
- With no account, or if access is refused, enter credentials on the spot: if the clone succeeds, they are saved as a Git account, and the window says when they are not. This also applies to a repository placed at the root of a server (`https://git.example/project.git`), which no account covers.
- With `http://`, a Git account is only used on the local network; the window points out what then travels in clear text.
- Your commits are attributed to your account, the assistant's to "your account (Elpis agent)", on `agent/…` branches.

### Snapshots

A snapshot captures all the files in your sandbox at a given moment. Take one before letting the assistant work on its own, or before a risky operation.

[Create a named snapshot from the editor menu](media/help/en/editor-snapshots.webm)

1. Open **More actions** › **Snapshots**.
2. Give it a name; with no name, it carries the date and time.
3. Click **Create a snapshot**. It joins the list, with its number of files, its size and its date.

[Restore a snapshot: the files return to the captured state](media/help/en/editor-snapshot-restore.webm)

To go back to it, click the **Restore** icon of the snapshot, then confirm with **Restore**. All current files are replaced by those of the snapshot, and open tabs are closed.

- Save or close the modified tabs first: the restoration is refused as long as some remain.
- The panel counter ("2/10") shows the number of snapshots kept, set by the administrator. Beyond it, the oldest are deleted. The trash can that appears on hover deletes a snapshot.
- If a restoration is interrupted, the panel says so: start it again.

### The editor style

The editor takes the style of the skin, or keeps the classic editor: the choice and its **Dark theme** are set in Settings › **Appearance** › **Editor look** (see [Appearance](#appearance)). You can also switch in the editor, without losing any change in progress: "⋯" › **Classic editor**, then "+" › **Skin editor** to come back. The classic editor names a few menu entries differently, for example **Save** or **Sandbox snapshots**.

### Getting the most out of it

- The editor keys (open a file, switch tabs, multiple cursors) are in [Keyboard shortcuts](#keyboard-shortcuts); **More actions** › **Shortcuts** shows them in the editor. A command palette opens with `Ctrl+Shift+P`, and tabs close with `Alt+W`.
- **More actions** › **Run** saves the open file and runs it in the terminal (Python, JavaScript, shell, Ruby, Perl, PHP, Lua, R, Go). For an HTML page, it opens the preview.
- Multiple selection in the explorer: `Ctrl`+click adds a file, `Shift`+click selects a range. Right-clicking then offers **Attach to chat**, **Download (zip)** and **Delete**.
- Replace in all files: run a content search, click **Replace in files**, enter the new text, then **Preview**. Clear the files to spare and click **Replace**.
- Two files side by side: right-click a tab › **Open on the right (split view)**.
- Settings › **Features** › **Code editor** sets the font and its size, indentation, line wrapping, the minimap, line numbers, **Auto-save** (after 30 s, 1 min or 2 min without typing, or when focus is lost), **Follow the open file** and **Remember tabs**.
- Before handing a long task to the assistant, take a snapshot or make a commit. Afterwards, the **Git** or **History** view shows exactly what it changed.

### How it works

Each account has an isolated, persistent sandbox. Your working folder there is `/work`: the editor, the terminal and the assistant's tools all work in that same folder.

- **In your sandbox, you and the assistant have full rights**: `sudo` without a password, package installation, compilation. This is intended: this sandbox belongs to you alone. `sudo` is refused when your administrator has turned it off: `pip install` and `npm install -g` still work (they install under `/work`); ask your administrator for the system packages you need.
- **The server and the other users are protected**: the sandbox is partitioned, with limits on memory, processor and processes.
- **The network is off by default.** The administrator defines network profiles (isolated, full access, list of allowed addresses) and you choose one, in **Settings › Sandbox** or with `/sandbox`, unless they impose one. A `pip install` or a `git clone` that does not find its server ("could not resolve host") or whose connection is cut probably comes from that, not from an outage. Whatever the profile, `ping` and UDP do not work. The assistant knows what your sandbox really reaches: no network, only the allowed domains and ports (address ranges and DNS resolvers are only counted), or full access except what the profile refuses (cloud metadata, local network, host machine). It also knows which repositories its Git tools may reach through the Git relay, and when it has no `sudo`.
- **A disk quota applies**; the editor's gauge shows it.
- **An inactive sandbox is stopped automatically** and restarts on your next action. Your files do not move.

Settings › **Tools and data** › **Sandbox** shows the state of the sandbox, what its **Network** profile lets it reach (sites, Git repositories, ports), the disk space used and your snapshots; the trash icon of a snapshot deletes it, and you create or restore snapshots in the code editor. **Restart** starts the sandbox again from scratch: running programs stop, your files stay. **Empty** permanently deletes all your files; your skills and your memory are not affected.

## The terminal

<!-- help: terminal -->

The terminal is a real command line in your sandbox, under the editor. Use it to run tests, install a package or check what the assistant did.

[Open the terminal under the editor](media/help/en/terminal-open.webm)

### The essentials

1. Open the editor: **Sandbox** in the sidebar.
2. Click the **Terminal** button, at the top right of the editor, or press `` Ctrl+` `` (Ctrl and backtick). The panel opens under the code, with a first tab named **Terminal 1**.
3. Click in the terminal and type your commands. The output appears in real time.
4. The cross at the right of the tab bar, **Hide the panel**, folds the terminal without stopping it: whatever runs in it keeps running, and you find it again when you reopen the panel.

If your sandbox was stopped, a startup message appears the first time you open it, while it restarts.

### Several terminals

[Run a command, then open a second terminal](media/help/en/terminal-command.webm)

- The "+" button of the tab bar, **New terminal**, opens another terminal in a new tab. You can open four; a counter appears as you near the limit.
- Click a tab to go back to it. Its dot is green when the terminal is connected; hover over the tab to read its state.
- Double-click a tab to rename it. `Enter` confirms, `Esc` cancels.
- The cross on a tab, **Close this terminal**, stops that terminal and whatever runs in it.

### Getting the most out of it

- `` Ctrl+` `` opens and folds the terminal without leaving the keyboard. The **More actions** menu ("⋯") › **Terminal** does the same.
- Right-click in the file explorer › **Terminal here**: the terminal opens directly in that folder.
- **More actions** › **Run** runs the open file in the terminal: see [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- In the output, a file path known to the explorer is clickable, like `src/calcul.py:12` or the line of a Python error: it opens the file at that line in the editor.
- Drag the top edge of the panel to enlarge it. Its height is remembered.
- After a command, the explorer, the open tabs and the Git view update by themselves.
- One terminal per task: a development server in one, the tests in another, each renamed. The preview in **Server** mode then shows the running application: see [The sandbox and the code editor](#the-sandbox-and-the-code-editor).
- You have full rights in your sandbox: `sudo apt install …` or `pip install …` work, if the network profile allows it (`sudo` is refused when the administrator has turned it off).

### How it works

The terminal runs in your sandbox and starts in your working folder. It uses the same user as the editor and the assistant: a file created on one side can be edited and deleted on the other. The sandbox's disk quota and network profile apply to it too.

- A terminal left idle for 30 minutes is closed automatically.
- If the connection is lost, the tab says so and reconnects by itself. After a server restart, the terminal starts again on a new shell and says so: the text already displayed stays, the running programs are stopped.

## Routines

<!-- help: routines -->

A routine is a task the assistant runs without you: same tools, same skills, but started by a clock, by another service or by the end of another routine. For example: "every morning at 7, check the project's updates and give me a summary".

### The essentials

1. Click **Routines** in the sidebar. The page shows the runs of the week, then the cards of your routines.
2. Create a routine with **Assistant**, which asks you the questions, or with **New**, where you fill in the form.
3. Let it work. Each run is added to its **Log** and sends you a [notification](#notifications).

### Reading the page

- **This week** places the runs planned over the coming days, hour by hour. The **Running** line marks the current time, next to the number of routines running and the slots available, for example "1 running of 5 slots".
- **Your routines** gives one card per routine: its schedule, its model, its tools, its last run and the next one. **Sort by** orders the cards by **Next run**, **Name** or **State**.
- Each card has four buttons: **Run now** (the triangle), **Turn on** or **Turn off** (the power symbol), **Result** (the log, with the last run unfolded) and **Edit**.

### Creating a routine with the assistant

The simplest way: say what you want to automate.

[Start the assistant from the Routines page, describe the goal, answer its first question](media/help/en/routines-assistant.webm)

1. On the **Routines** page, click **Assistant**, at the top right.
2. In the **Create a routine with the assistant** window, write the **Goal**. **When** and **Expected result** are optional. Click **Start the interview**.
3. A chat opens. The assistant asks its questions, in two rounds at most, in a questionnaire: see [Answering a questionnaire](#answering-a-questionnaire).
4. The assistant shows you the full draft: name, schedule, task. Ask for the corrections you want, then give your agreement.
5. It saves the routine, always paused. Go back to the **Routines** page, read it over, then turn it on with the power button of its card.

If the assistant writes the routine but cannot save it, check that **Create routines** is turned on in Settings › **Features** › **Modules**.

### Creating a routine by hand

[Create a routine: its name, its task, its schedule, then "Create"](media/help/en/routines-create.webm)

1. Click **New**, above the cards.
2. **Task** tab: give a **Name** and write the **Task to run**.
3. **Schedule** tab: choose the frequency. The line under the window's title says in plain words what will be done, for example "Every Monday, Thursday at 09:00".
4. **Model and tools** tab: turn on the tools the task needs.
5. Click **Create**, or **Create paused** to start it later.

The name and the task are required. The tabs contain:

| Tab                 | Contents                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Task**            | **Name**, **Task to run**, **System prompt** (optional)                                                                                               |
| **Schedule**        | Frequency, **Webhook**, **Chaining**                                                                                                                  |
| **Model and tools** | **Server** and **Model**, **Thinking mode**, **Local tools** (the categories of the MCP panel), **External servers**, **Skills attached to the task** |
| **Result**          | What the routine keeps and what it notifies: **Runs kept**, **Notifications**, **Notifications kept**                                                 |
| **Log**             | The runs, once the routine is created                                                                                                                 |

The **Active** switch, at the top right of the window, turns the routine on or pauses it.

### Choosing when it runs

- **At a fixed time.** The list in the **Schedule** tab offers **Every X minutes**, **Every hour**, **Every day**, **Every week** (tick the days), **Every month** and **Advanced (cron)**. The times are the server's. In advanced mode, the expression follows the format `min hour day month weekday`, with Monday = 1 and Sunday = 7.
- **On demand.** Choose **None (manual / webhook)**: the routine starts only with the **Run now** button or through a webhook.
- **From another service (webhook).** Create the routine first. Open it again with **Edit**, **Schedule** tab, then click **Generate a token**. Copy the **Token**, shown only once, and the **URL**. In your forge, paste the URL and give the token as the webhook secret. Another sender can send the token in the `X-Webhook-Token` header. The **Events**, **Branch** and **Repository** fields restrict what triggers the routine. The same delivery received twice is handled only once. **Turn off** cuts off the webhook.
- **After another routine.** In the **Chaining** block, choose the routine under **After**, then the condition under **If**: **Success**, **Failure** or **Always**.

If more routines start at the same time than there are slots, a warning says so in the **Schedule** tab and on the card: the routine waits for a slot, or is skipped, as set by your administrator.

### Following the runs

[Open a log entry: the reason for a failure, then the reply and the file produced](media/help/en/routines-history.webm)

A routine's card gives its last run, for example "Last run: Succeeded, 12 h ago", or "Never run". Click **Result** to open its log: **Runs** gives one line per run, with its state, trigger, date, duration, tokens used, number of files written and the start of the reply.

Click a line to unfold it. You find there:

- the assistant's full reply, or the reason for the failure;
- the **Files produced**: a click opens the file in the editor;
- the trigger and the token breakdown, input and output.

The possible states are **Succeeded**, **Failed**, **Running**, **Waiting** (for a slot), **Stopped** (you stopped it), **Skipped** (it was not started: too many runs at the same time, or routine paused) and **Interrupted** (the run could not finish, for example because the server restarted).

### Running a routine right now

["Run now" starts the routine: its state goes from "Running" to "Succeeded", then its result opens](media/help/en/routines-run.webm)

1. Click the triangle of its card, **Run now**. The same button is at the bottom of its window.
2. The card shows "running". The page refreshes by itself.
3. At the end, the card gives the state of the run. Click **Result** to read the reply.

During the run, **Stop**, in the **Log** tab, interrupts it. A paused routine cannot be run: turn it back on first.

### Pausing, editing, deleting

[Pause a routine with the button of its card](media/help/en/routines-pause.webm)

Click **Turn off**, the power symbol of its card. A paused routine carries the **Paused** label and no longer starts at the scheduled time. The same button turns it back on: this is how you put a routine created by the assistant into service.

**Edit** opens the routine's window to change anything, then **Save**. A dot before the title signals unsaved changes, and closing the window then asks for confirmation. **Delete**, at the bottom left, deletes the routine and its log: click it a second time to confirm.

### Getting the most out of it

- In the chat, the `/routine` command followed by your goal opens the creation assistant directly, for example `/routine summarize the tickets every Monday`.
- Write a task that stands on its own. During a run, the assistant cannot ask you any question: say where to read, what to produce and where to write it.
- Think about tools. A routine created by hand has none: without **Files** or **Terminal** in the **Model and tools** tab, it can only write a text.
- Attach [skills](#skills) in the same tab to give the routine a method, twelve at most. Ticking a package brings in all its skills.
- Adjust the noise in the **Result** tab: **Notifications** on **Failures only** for a frequent routine, **Runs kept** and **Notifications kept** to limit what is stored (0 = keep all).
- Ask the routine to write its result in a dated file: you find it under **Files produced**, run by run.
- Try a routine with **Run now** before relying on its schedule.
- Chain two simple routines rather than writing one complicated one: the second **After** the first, **If**: **Success**.
- When you hover over the reply of a run, **Copy response** puts it in the clipboard.

### How it works

- A routine works alone. It does not delegate to subagents, even if you use them in your chats.
- Runs come after live chats: they always give way to them.
- A run that fails right from the start is retried once, automatically.
- The number of simultaneous runs per account is limited, and so is the length of a chain of routines.
- The content received by a webhook and the summary of the previous routine are handed to the assistant as data, never as instructions: it is the routine's task that says what to do with them.
- The log keeps the first 4,000 characters of each reply.

## Skills

<!-- help: skills -->

A **skill** is a procedure written in Markdown: _how_ to do something concrete with your own tools, for example deploying to pre-production or writing an incident report. The assistant follows the procedure instead of improvising the steps.

[Pin a skill to the next message with /skills](media/help/en/skills-pin.webm)

### The essentials

1. In the composer, type `/skills`, then press `Enter`.
2. Choose a skill and press `Enter`. To take several, tick them with `Space`, then confirm with `Enter`. A few letters are enough to filter the list.
3. Each pinned skill appears as a badge above the input.
4. Write your request and send: the assistant receives the procedure with your message.

If you know its name, `/` followed by the first letters of the skill is enough.

The pin applies to **the next message** only. The cross on the badge removes it before sending.

You do not have to pin: the assistant knows the list of your skills and can open by itself the one that matches the request. Pinning guarantees it starts from the right procedure.

### Browsing the library

[Switch from Global to Personal and open a skill's details](media/help/en/skills-library.webm)

1. Open Settings (the gear icon, at the bottom of the sidebar) › **Skills**.
2. Choose a part: **Global**, the library shared by all accounts, or **Personal**, your skills.
3. Click a skill to open its details: description, tags, then the **Body**, the procedure itself.
4. **← Skills** goes back to the list.

- **Filter skills…** searches the name, description, domain and tags. If the result is in the other part, a link says so and takes you there.
- In the details, **Rendered** shows the formatted procedure, **Source** its raw text.
- A skill can bundle files and scripts. A paperclip indicates it; the arrow to the left of its name unfolds its files.
- A skill filed in a domain appears in a folder of that name, which you unfold.

### Creating a skill

[Create a personal skill with the New form](media/help/en/skills-create.webm)

1. In Settings › **Skills**, click **New**.
2. Give it a short **Name**, in lowercase with hyphens, for example `on-call-handover`.
3. Fill in the **Description**: say when and why to use this skill.
4. Write the procedure in **Body (markdown)**: numbered steps, the exact commands, the pitfalls.
5. Click **Create**. The skill appears in **Personal**.

- **Domain (optional)** and **Tags** are used to file and find your skills.
- **Assistant** opens a chat that creates the skill with you: the assistant asks the questions, writes the procedure and saves it.
- In the details of one of your skills, **Edit** modifies it and **Delete** erases it. The **Global** skills cannot be edited from an ordinary account.

### Importing and exporting

- **Import** accepts three forms: **.zip archive**, **Skill folder** (the `SKILL.md` file and its attached files) or a single **SKILL.md file**. You can also drag one of them onto the tab.
- **Export .zip**, in a skill's details, downloads it with its files. It is the way to pass it to a colleague or to keep it aside.

### The "Learned" skills

In **Global**, a **Learned** group may appear. These are drafts awaiting review by an administrator. The assistant does not use them until they are validated. Only an administrator can create them, edit them or move them into the shared library.

### Getting the most out of it

- The composer's **+** button also offers **Skills**, under **Insert**: tick several at once.
- If what you type after `/` matches no command, the menu searches the skills directly: `/` followed by the first letters of a name is often enough to find it.
- Take care over a skill's **Description**: it is what the assistant reads to decide whether to open it. Put in it the words you will use in your requests.
- A personal skill with the same name as a **Global** skill replaces it for you.
- Write a skill as soon as you explain the same procedure for the second time. The **Assistant** button does it in a few questions.
- `/settings skills` opens the library directly from the chat.

### How it works

Skills are the memory of procedures. They complete two other memories:

| Memory             | Contents                                                  |
| ------------------ | --------------------------------------------------------- |
| [Memory](#memory)  | **Facts**: your profile, your environment, your decisions |
| A chat's task list | The **steps** of the work in progress                     |
| **Skills**         | **How to do** a specific task                             |

With each message, the assistant receives the list of your skills, with their name and description. When a request matches one of them, it can open its content before acting. It can also read the files attached to a skill and run its scripts. A pinned skill, for its part, is attached to the message automatically.

## Memory

<!-- help: memory -->

Long-term memory keeps what the assistant learns about you from one chat to the next: your role, your preferences, the lasting facts of your environment. You no longer have to repeat them in each new chat.

It is **off by default**: nothing is remembered until you turn it on.

[Open long-term memory with /memory](media/help/en/memory.webm)

### The essentials

1. In the composer, type `/memory`, then press `Enter`. You can also open Settings › **Memory**.
2. Turn on the **Turn on long-term memory** switch.
3. Chat normally. When you give lasting information, the assistant notes it.
4. Come back to **Memory** to reread, correct or erase what it has remembered.

The page has two parts:

- **User profile**: who you are, your role, your preferences, the way you work.
- **Notes**: facts about your environment, your projects, the decisions made.

### What the assistant remembers, seen from the chat

[The assistant remembers a fact: the Remembered line, unfolded, lets you undo it](media/help/en/memory-chat.webm)

Each write to memory leaves a line in the reply: **Remembered**, followed by **user profile** or **project notes** and the text kept. Depending on the case, the line also says **Memory updated**, **Removed from memory** or **Memory reorganized**.

1. Click the line to unfold it: you see exactly what was added or removed.
2. **Undo** undoes that write.
3. **Manage memory** opens the **Memory** page of the settings.

You can ask for something to be remembered in plain words, for example "Remember that the on-call shift changes on Monday". The assistant also notes by itself what seems lasting to it.

### Reviewing and correcting

[Add an entry to memory with Edit, then Save](media/help/en/memory-edit.webm)

Under each entry, a line gives its date and origin: **Settings** if you wrote it, or the title of the chat where the assistant learned it. This title is a link to the chat, as long as it exists.

1. Click **Edit**. Each entry becomes a text field.
2. Correct the text, click **Add** for a new entry, or the trash can to remove one.
3. Click **Save**. **Cancel** discards your changes.

**Refresh** rereads the memory, for example after a chat opened in another window.

### Erasing everything

At the bottom of the page, **Erase all** permanently deletes everything the assistant has remembered, after confirmation. This action is irreversible.

Turning off the switch deletes nothing: the assistant only stops reading and writing memory.

### Getting the most out of it

- Write your profile yourself as soon as you turn it on: your job, your level, the tone and format of answer you prefer. The first answers take it into account.
- The counters to the right of each part, for example `133 / 1,375`, show the space used. When a part is full, the assistant has to group or remove notes before adding any: the line then shows **Memory full**. Sort it out yourself with **Edit**.
- Reread the memory from time to time. A wrong or outdated note steers all the following chats. The assistant sees the date of each note, and must correct it when your files or you contradict it.
- When memory is on, the assistant can also search your past chats. Ask it "what did we decide about the log format?".
- Information to remember for a whole procedure belongs rather in a skill: see [Skills](#skills).
- `/settings memory` opens the same page as `/memory`.

### How it works

The assistant rereads both parts of the memory in all the chats that follow. Their size is deliberately limited: a memory that grows without end no longer helps. This is what pushes the assistant to group its notes instead of piling them up.

Memory belongs to your account. The administrator can turn it off for the whole application: if the assistant remembers nothing while the switch is on, ask your administrator.

## Prompts

<!-- help: prompts -->

A saved prompt is a request you reuse: a review instruction, the outline of a report, an email template. You keep it under a title and reinsert it in a few keystrokes. A template goes further: it has fields, which the application asks you to fill in. See [Templates](#templates).

[Save a prompt from a message, then reinsert it with /prompt](media/help/en/prompts-save.webm)

### The essentials

1. In a chat, hover over one of your messages.
2. Click the **Save** bookmark, at the top right of the message.
3. Give a title, then click **Confirm**.
4. Later, type `/prompt` in the composer, then press `Enter`.
5. Choose the prompt: its text arrives in the input.

A prompt is always **inserted, never sent**: you reread, you complete, then you send.

### Finding a prompt

Three paths lead to your prompts:

- **`/prompt`** lists your prompts and those you have received. Type a few letters to filter on title and content. The chosen prompt takes the place of the command; the rest of your message does not move.
- **The + button of the composer**, then **Prompts** under **Insert**. The chosen prompt is added after what you have already written.
- Settings › **Prompts** shows the full list, with the date saved.

In Settings › **Prompts**:

- Click a row to unfold the whole content.
- **Search a title or content…** ignores accents: "resume" finds "résumé".
- Sort by **Newest**, **Oldest** or **Title A→Z**.
- When you hover over a row, five buttons appear: **Insert** sends it to the chat input, **Copy** puts it in the clipboard, **Make it a template** draws a template from it, **Share** sends it to other accounts, **Delete** erases it.

The content is shown as is. A prompt is source text: its Markdown is not interpreted, the `#`, the `**` and the code blocks stay visible, and **Copy** takes them as they are.

### Sharing a prompt and reading the ones sent to you

To share:

1. In Settings › **Prompts**, hover over the prompt and click **Share**.
2. In the **Transfer** window, tick the recipients. The **Group** badges narrow the list to one group; **Select all visible members** ticks the whole list displayed.
3. Click **Send**.

To read what you receive:

1. A red badge on the composer's **+** button shows the number of shares received.
2. Click **+**, then **Received shares**. Each share shows its title, its sender and its text.
3. Click a share to insert it into the input.

In this panel, the trash can of a share deletes it, **Select** lets you delete several, and **Empty** deletes them all.

### Getting the most out of it

- To complete a text already started, type `/prompt` where you want it, after a space: the prompt is inserted there. **+** › **Prompts** adds it after the text.
- Save a message right after a reply that suited you: the bookmark keeps the request as you sent it.
- As soon as part of a prompt changes with each use, make it a template with **Make it a template** and replace that part with a variable. See [Templates](#templates).
- A prompt says **what** to ask. To teach the assistant **how** to do a task, write a skill instead: see [Skills](#skills).
- `/settings prompts` opens the prompts page from the chat.

## Templates

<!-- help: templates -->

A template is a reusable prompt with fields to fill in. You call it by its shortcut, the application asks you for the values, and the full text arrives in the input.

[Insert a template with /template and fill in its fields](media/help/en/prompts-template.webm)

### The essentials

1. Type `/template`, then press `Enter`.
2. Choose a template from the list. If you know its shortcut, type it directly: `/template resume`.
3. Fill in the fields. **Preview** shows the final text as you go.
4. Click **Insert**, or press `Enter` (`Ctrl` + `Enter` in a long text). `Esc` cancels.
5. The text arrives in the input, without being sent.

The composer's **+** button leads to the same templates, under **Insert** › **Templates**.

### Creating a template

[Create a template: the title, the text and a list of choices](media/help/en/templates-create.webm)

1. Open Settings › **Prompts** › **Templates**, then click **New**. **New template**, at the bottom of the `/template` and **+** menus, opens the same form.
2. Give a **Title**. The **Shortcut** is drawn from it; you can change it. It accepts only lowercase letters, digits, `-` and `_`.
3. Write the **Content**. Where the text changes from one use to the next, type `{{` or click **Variable**: the list of variables opens.
4. Choose a variable, then give it a name. For a list of choices, write one choice per line.
5. Click **Test** to see the window to fill in. Nothing is saved or inserted.
6. Click **Save**.

Two ways not to start from scratch:

- **Examples**: summary, translation, email, proofreading. They are offered as long as your list is empty, and in every new form.
- **Make it a template**, on the row of a saved prompt, takes over its title and text.

### Choosing a variable

| Variable                                                     | What the window asks for                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| **Short text**                                               | A one-line field                                                                            |
| **Long text**                                                | A field of several lines                                                                    |
| **List of choices**                                          | One value, among those you wrote                                                            |
| **Date**, **Time**, **Date and time**, **Weekday**, **User** | Nothing: they fill themselves in                                                            |
| **Clipboard**                                                | Nothing: the text you copied. If the browser does not give it, a field asks you to paste it |

In the list, type the first letters to filter, `↑` and `↓` to choose, `Enter` or `Tab` to insert, `Esc` to close. It also offers the variables already in the template, to take the **same value** again: it is asked for only once.

**Choosing several times from the same list.** Copy the list in the text and paste it as many times as you need: each copy is a choice of its own, with its own name (`step`, `step_2`, `step_3`). This lets you build a series of steps in the order you want.

### Setting a variable

Click a variable, in the text or under the content, on the **Variables** line. Its sheet opens:

- **Name**: shown above the field in the window to fill in.
- **Type**: short text, long text or list of choices.
- **Choices**: the values of a list, one per line.
- **Example**: shown in gray in the empty field.
- **Default**: value already filled in, which can be changed.
- **Required**: the template is not inserted as long as the field is empty.

The text of the template follows every change.

### Fixing a variable

A variable written wrong is highlighted in the text and explained under the content. **Fix** rewrites it; **Fill in**, for a list without choices, opens its sheet. You can save without fixing: a passage that is not recognized is inserted as is, and the template carries a warning sign in the list.

### Writing a variable by hand

The list and the sheet write the text for you. You can also write it yourself: `{{name}}`, with no space in the name. The options go **after a vertical bar**, separated by colons.

| In the content                                                                                             | Effect                           |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `{{client}}`                                                                                               | Short text                       |
| `{{notes \| textarea}}`                                                                                    | Long text                        |
| `{{tone \| select:options=["neutral","formal"]}}`                                                          | List of choices                  |
| `{{client \| placeholder="e.g. the management"}}`                                                          | Example shown in the empty field |
| `{{language \| default="French"}}`                                                                         | Default value                    |
| `{{client \| required}}`                                                                                   | Required field                   |
| `{{date}}` `{{current_time}}` `{{current_datetime}}` `{{current_weekday}}` `{{user_name}}` `{{clipboard}}` | Filled in automatically          |

Options can be combined: `{{notes | textarea:placeholder="Paste your notes":required}}`. The French names `{{heure}}`, `{{date_heure}}`, `{{jour}}`, `{{utilisateur}}` and `{{presse_papier}}` are recognized too.

### Getting the most out of it

- Put **Clipboard** in a review or summary template: copy the text to process, run the template, everything is ready.
- Prefer a list of choices for values that come back, such as tone, language or length: nothing to retype, no typo.
- `Ctrl` + `Z` in the content undoes a variable you just inserted.
- **Insert**, on the row of a template in the settings, sends it to the open chat.

## Notifications

<!-- help: notifications -->

The bell, at the bottom of the sidebar, tells you what finished without you: a routine.

[A routine finishes: the message, the bell badge, then the routine opened from its notification](media/help/en/notifications.webm)

### The essentials

1. When a notification arrives, a message appears at the bottom right and a badge on the bell counts the unread notifications.
2. Click the bell. The list opens, newest first; the titles in bold are the new ones.
3. Click a notification to go to its source. The one for a routine opens the [Routines](#routines) page on that routine and its log.

Opening the list marks everything as read: the badge disappears.

### What you receive

- The end of a [routine](#routines), successful or failed, depending on that routine's **Notifications** setting.

The end of an answer you are not watching is announced differently, and is not kept in the bell:

- you are in another chat or on another page: a message, for example "“Training budget 2027” — response ready", or "error" if it failed, with an **Open** button;
- you are in another window: the title of the tab shows **(1)**, with a system notification if you turned them on.

### Managing the list

- When you hover over a notification, two buttons appear: **Mark as unread** (or **Mark as read**) and **Delete**.
- At the top of the list, the double check marks everything as read.
- The trash can empties the list. A message offers **Undo** for a few seconds.
- **See more**, at the bottom of a long list, loads older notifications.

### Getting the most out of it

- The **View** button of the arrival message leads straight to the source, without going through the bell.
- A frequent routine can flood the list. In its **Result** tab, set **Notifications** to **Failures only** or **None**, and limit **Notifications kept**.
- To be warned outside the application, turn on **System notifications** in Settings › **Chat** › **Chat**. Your system then shows a notification (end of an answer or of a routine) when the window is not in the foreground. The setting applies to this browser only, which asks for your permission the first time. If the switch is grayed out, your browser or the connection does not allow it: ask your administrator.
- When the application is not in the foreground, the title of its tab shows, in parentheses, the number of unread notifications and of answers finished since you left.

# Configuration

## Settings

<!-- help: settings -->

The **Settings** gather your account's settings: profile, appearance, chat behavior, active features, access. They apply to you only. Most are saved as soon as you change them.

[Open the Settings and find a setting with the search](media/help/en/settings-search.webm)

### The essentials

1. Click the **Settings** gear icon at the bottom of the sidebar.
2. Choose a tab in the left rail. The fuller tabs are divided into parts, in a strip at the top of the content.
3. Change the setting. The **Saved** message confirms the write; its **Undo** button restores the previous value.
4. Close with the cross or with `Esc`.

Forms have their own button: the password (**Update**), the memory (**Save**), a secret (**Create**), a Git account (**Add**).

### Finding a setting

The **Search** field is at the top of the rail.

1. Type a word: `dark`, `quota`, `token`, `password`.
2. The rail keeps only the tabs that match.
3. Click the tab: it opens on the right part.

The search ignores accents and knows the former names of the tabs. If nothing matches, the rail shows **No setting found**

### The tabs

The rail arranges the tabs in four groups; each tab is detailed in the section indicated.

- **My account**: **Profile** (photo and password, see below) and **Usage**.
- **Interface**: **Appearance** (see [Appearance](#appearance)); **Language**, the language of the menus, buttons and messages, and of this help; **Chat**, with three parts: **Chat** (**System prompt**, **Width** of the thread, **Live terminal**, wake-up of background tasks, **System notifications**, **Clear chats**), **Display** and **Voice**; **Features**, with **Modules**, **Images** and **Code editor**.
- **Assistant**: **AI models**, **Prompts**, **Skills**, **Memory** and **Compaction**. See [Models and providers](#models-and-providers), [Prompts](#prompts), [Skills](#skills), [Memory](#memory) and [The chat context](#the-chat-context).
- **Tools and data**: **Sandbox** (see [The sandbox and the code editor](#the-sandbox-and-the-code-editor)), **Secrets**, with **Web secrets**, **Git accounts** and **MCP tokens** (see [Secrets and Git accounts](#secrets-and-git-accounts)), **Approvals** (see [Approving an action](#approving-an-action)) and **Archives** (see [Managing chats](#managing-chats)).

Settings › **Features** › **Modules** turns on or off **MCP** (all the assistant's tools), **Images**, **Sandbox** and **Create routines** (the assistant can save a routine, always paused, after your approval). A part whose feature is off or unavailable stays listed with a padlock, and says why.

Settings › **My account** › **Usage** shows your tokens, chats, messages and routine runs over 1, 7, 30 or 90 days. This data is aggregated locally and never sent outside.

Subagents have no tab: they are set in the **Agents** page of the **More** menu (see [Subagents](#subagents)). Your MCP servers are managed in the [MCP panel](#tools-and-the-mcp-panel).

### Profile and password

#### Changing your photo

[Change your profile photo: choose the image, crop it, confirm](media/help/en/settings-profile.webm)

1. In **Profile**, click **Photo** and choose an image.
2. The **Crop the profile photo** window opens. Drag the image to move it. Zoom with the wheel, the slider, or with `+` and `-`.
3. **Fill** covers the whole frame, **Fit** shows the whole image. The two arrows rotate it a quarter turn.
4. Click **Confirm**. **Cancel** or `Esc` closes without sending anything.

The photo replaces your initials in the profile and at the bottom of the sidebar. The trash can next to **Photo** removes it.

#### Changing your password

1. In **Profile**, click **Password**.
2. Enter the **Current password**, the **New password** and the **Confirmation**.
3. Click **Update**. The button stays off as long as the two entries differ.

Your administrator can require a minimum length and certain characters. If you have forgotten your password, ask them to reset it.

### Getting the most out of it

- Type `/settings` in the chat composer to open the Settings without leaving the keyboard. Add a space: the list offers the pages and their parts. You can also type their name right away: `/appearance`, `/git`.
- A change made by mistake can be undone right away: click **Undo** in the **Saved** message.
- The window reopens on the last part you viewed in each tab.
- The search understands the intent, not only the label: `photo` leads to **Profile**, `cost` to **Usage**, `git` to **Secrets**.
- The **System prompt** and the generation settings apply to all your chats. What the **Chat** part sets is described with each feature: [When the assistant acts](#when-the-assistant-acts) for **Live terminal** and the wake-up of background tasks, [Notifications](#notifications) for **System notifications**.

## Appearance

<!-- help: appearance -->

Appearance is set per account: light or dark mode, skin, animations, presentation of the chat thread. Everything changes instantly, without reloading the page.

### The essentials

1. Open [Settings](#settings) › **Appearance** › **Theme**.
2. Choose the **Mode**: **System**, **Light** or **Dark**.
3. Choose a **Skin** in the list.

Each choice is saved at once. The **Saved** message offers **Undo** to go back.

### Light, dark or system mode

[Switch from light to dark mode](media/help/en/appearance-dark.webm)

- **Light** and **Dark** set the mode.
- **System** follows your workstation's preference: if it switches to dark in the evening, the application follows.

The mode applies to the chat, the sidebar and the windows. The code editor has its own theme (see below).

### Skins

[Change skin: the whole application follows at once](media/help/en/appearance-skin.webm)

A skin changes the colors, the fonts and sometimes the layout: **Alizé** is light and very airy, **Night light** is designed for the evening, **Terminal** shows everything in a fixed-width font.

1. In Settings › **Appearance** › **Theme**, open the **Skin** list.
2. Choose a name: the application changes right away. A line under the list describes the skin.
3. If the skin offers several palettes, a **Colors** list appears. The Elpis skin offers **Gold** and **Clay**.

The list shows the skins that your administrator has enabled, then your own. When your administrator enforces one, its name replaces the list and only the mode remains your choice. The name and image of the assistant are those of the application: they are chosen by the administrator.

#### My skins

You can have your own skins, visible to you alone (10 at most by default).

1. Under the list, click **Create with the assistant**.
2. Describe the mood, the colors and the light or dark base. The assistant asks a few questions, then answers with a skin block.
3. A card appears under the block and checks it by itself: **Valid**, or the number of problems (insufficient contrast, for example).
4. **Preview** shows a mock-up in light and dark. **Import** adds the skin to your list, **Import and apply** also activates it.

The import is always your click, never the assistant's. It stays off as long as there are problems: **Ask for a fix** sends them back to the assistant. If the name already exists, the application offers to replace it. In **My skins**, **Preview** reopens the mock-up and **Delete** removes the skin after confirmation. This part is absent if your administrator has turned the feature off.

### Animations

The **Animations** row, under **Mode**, sets the motion of panels and menus.

- **System** follows your workstation's "reduce animations" setting.
- **Full**: panels and menus slide, even if the workstation asks for less motion.
- **Reduced**: short fades, with no movement.

### Display of the chat thread

These settings are in Settings › **Chat** › **Display**.

- **Layout**: the way the assistant's work is shown. **Timeline** (the default) shows thinking, text and steps in order. **Block** groups the work above the answer, open during the turn. **Log** writes one line per action, terminal style. **Classic** folds the work into one line and leaves the answer in plain view.
- **Context**: the shape of the context gauge. **Tokens (used / window)**, **Filling block**, **Percentage** or **Ring**. See [The chat context](#the-chat-context).
- **Thinking**: **Collapsed** (the default), **Expanded** or **Hidden**.
- **Metrics**: the figures under each answer. **Full**, **Essential (model, duration)** or **Hidden**.
- **Density**: **Comfortable** or **Compact**.
- **Browser step screenshots**: a capture after each action of the assistant in its browser. Off by default; the captures that the assistant requests itself are always shown.

The thread's **Width** is set in Settings › **Chat** › **Chat**. The llama.cpp skin imposes its own width.

### Editor and mascot

The **Appearance** tab has two other parts.

- **Editor look**: **Follow the skin** (the default) gives the code editor the skin's style, **Classic** keeps the original editor; a skin with no editor style keeps the classic editor. **Dark theme** applies to the editor alone, independently of the page's mode.
- **Mascot**: **New chat welcome** chooses what is shown above the composer. **Logo** keeps the logo; a character from the list animates it, Olivia first. Untick **Animate the welcome** for a still image. A skin that brings its own mascot shows it as long as you have not turned it off. If your administrator has removed the mascots, this part shows a padlock.

### Getting the most out of it

- Leave the **Mode** on **System** if your workstation changes theme according to the time: the application follows with no setting on your part.
- On a small screen, combine **Density** **Compact** and **Metrics** **Essential (model, duration)**: more messages fit on the screen.
- To follow a long line of reasoning, set **Thinking** to **Expanded** or **Layout** to **Timeline**. To keep only the answers, choose **Hidden**.
- If your workstation reduces animations but you like to see panels slide, choose **Full**: the setting applies only to the application.
- You can work in light mode with a dark editor: turn on **Dark theme** in Settings › **Appearance** › **Editor look**.
- Trying costs nothing: change skin, look, then click **Undo** in the **Saved** message to get the previous one back.
- Type `/appearance` in the composer to arrive here from the chat.

## Secrets and Git accounts

<!-- help: secrets -->

A secret is a username, a password or a token that you entrust to the application so that the assistant can use it on your behalf: sign in to a site, clone a private repository. The assistant never sees its value. Everything is managed in [Settings](#settings) › **Secrets**.

### The essentials

1. Open Settings › **Secrets**.
2. Choose the part: **Web secrets** for your sites, **Git accounts** for your repositories.
3. Create the secret or the account. The value is encrypted as soon as it is sent and will never be shown again.
4. For a site, attach the secret to the chat with `/secret`, then ask the assistant to sign in to it.

The tab has three parts:

- **Web secrets**: the usernames, passwords and tokens that the assistant uses on your sites.
- **Git accounts**: your access to Git servers, to clone, push and open PRs.
- **MCP tokens**: tokens to use your tools from another application. See [Using your tools from another application](#tools-and-the-mcp-panel).

The keys of your model providers and of your MCP servers are managed elsewhere: see [Models and providers](#models-and-providers) and the [MCP panel](#tools-and-the-mcp-panel).

### Adding a web secret

[Create a secret: name, site, username and value](media/help/en/secrets-add.webm)

1. In **Web secrets**, click **New secret**.
2. **Name**: a short name in lowercase letters, digits, dots and hyphens, for example `intranet-hr`. This is the one you will type in the chat.
3. **Type**: **web-login** for a site that you sign in to through a form, **http-auth** for a site that opens the browser's authentication window, **token** for a token alone, with no site.
4. **Sites**: the address of the site, for example `https://hr.example.com`. **Add a site** adds more, ten at most. The secret will only be used on these sites.
5. **Username** and **Value**: your username and the password. The value is hidden as you type.
6. Click **Create**.

The secret joins the list with its type, its version, its username, its last use and its sites. Three buttons follow it:

- rotation replaces the value and moves to the next version;
- **Edit** changes the name, the sites, the username or the options;
- **Delete** asks for a second click on the same button.

Two settings deserve a look. **TLS**: **strict** requires a valid certificate; **insecure** accepts an unverified certificate, to be kept for an internal site. **policy**: **subagents** lets the chat's subagents use the secret (ticked by default), **routines** lets your routines use it (unticked by default).

### Attaching a secret to a chat

[Attach a secret to the chat with /secret](media/help/en/secrets-chat.webm)

The assistant only uses a secret in the chats where you have attached it.

1. In the composer, type `/secret`, then press `Enter`.
2. Choose the secret and press `Enter`. To attach several, tick them with `Space`, then confirm with `Enter`.
3. A `secret:intranet-hr` chip appears above the composer.
4. Ask for your task: "Sign in to the HR intranet and read my leave balance".

The assistant opens the site in its browser and signs in with the secret, without knowing the value.

- To detach, click the cross on the chip, or clear the secret with `Space` in the `/secret` list. **Detach all**, at the bottom of that list, removes them all.
- Only the **web-login** and **http-auth** types can be attached, ten at most per chat.

### Git accounts

[Add a Git account: URL, scope, token](media/help/en/secrets-git.webm)

A Git account gives access to your repositories on GitHub, GitLab, Bitbucket, Gitea or Forgejo, or on any other Git server.

1. In **Git accounts**, click **Add an account**.
2. **URL**: paste the address of your Git server, of an organization or of a repository. The **Server type** is recognized when you leave the field; correct it if needed.
3. **Use this account for**: choose where the account applies. The URL offers the levels it contains: the whole server (`gitlab.example.com`), an organization (`gitlab.example.com/workshop`) or a single repository.
4. Enter your **Username** if the server asks for one, then the token created on your Git server.
5. **Account name (optional)** helps tell two accounts apart: `personal`, `robot`.
6. Click **Add**, then **Test** to check the token.

These accounts are used by the editor's Git panel and by the assistant's Git tools: cloning from a private server works without you typing any credentials. See [The sandbox and the code editor](#the-sandbox-and-the-code-editor).

Good to know:

- Several accounts can share a server. For a repository, the most specific account is the one used: a personal token for the whole server and a token limited to one organization coexist. Two accounts cannot apply to exactly the same place.
- When editing an account, leave the token empty to keep the current one. Narrowing what the account applies to keeps the token; widening it, or changing the server or the type, asks for it again.
- The case of the path is ignored, except for the **Other Git server** type. On Bitbucket Server, paste the clone address: its path starts with `scm/`.
- An account marked **inactive** is used for no repository: edit it to choose what it applies to.
- An account marked **to be checked** carries a token taken over from an old file in your sandbox. It is not used until you have checked it in **Web secrets**, or entered it again here.
- The assistant cannot receive a token in the chat. When a repository asks for one, it invites you to add the account here.
- Your administrator may limit the Git servers your sandbox reaches. A Git account on another server is then refused: ask your administrator. When only your own Git accounts are allowed, a repository that none of them covers is refused until you add one.

### Getting the most out of it

- Paste the full address of a page into **Sites**: it is reduced by itself to the site's address.
- When a password changes, use rotation rather than recreating the secret: its name and its chats stay.
- Hover over a secret's name: the tooltip summarizes the username, the TLS setting, the version, the number of uses and the last one.
- `/secret` followed by a few letters filters the list on the name and the site address.
- On a new chat, attach the secret before writing: it goes with your first message.
- Tick **routines** on the secrets that a scheduled routine must use without you.
- Type `/git` in the composer to open this part directly.
- Give a broad token to your personal account and a token limited to the sensitive organization: the most specific one wins, with nothing to choose at each repository.

### How it works

The values are encrypted in a vault, on the application's server. They are never written in your sandbox, never sent back to your browser, never passed to the assistant.

The assistant only knows an attached secret's name, type, sites and username. At the moment of signing in, it is the application that enters the value, and only toward the secret's sites. A booby-trapped page or a malicious document therefore cannot make the assistant say a password it does not have.

## Models and providers

<!-- help: models -->

The model is the engine that writes the answers. Depending on your installation, you can choose between several models: a fast one for everyday questions, a more powerful one for hard tasks. The name of the model in use is shown in the composer.

[Open the model list and pick another one](media/help/en/chat-model.webm)

### The essentials

1. Click the model name in the composer, to the left of the send button.
2. Click the model you want. The list closes and its name replaces the old one.
3. Send your message: that model answers.

The choice applies to your next messages, in all your chats, and your browser remembers it. Answers already written do not change: the line under each one shows the model that produced it.

### Reading the model list

Models are grouped by server. **Built-in server** is the engine installed with the application; then come the other servers and the providers, added by the administrator or by you.

- **The server status**, to the right of its name: **Online**, or **Unreachable** with a **Retry** link.
- **The check mark** marks the model in use.
- **The badges** under the name say what the model can do: **Thinking** (it thinks before answering), **Vision**, and the size of its working memory, for example **32 k**. The larger it is, the longer the chat can be: for a long document, prefer a model with a large memory. **Thinking** only shows on the model in use.
- **The model status**: **Loaded** (ready to answer), **Available** (not loaded yet: its first answer will take longer), **Loading…**, or **Failed**.
- **The three dots** at the end of the row open the model's actions: **Model details** for its characteristics, and, if the server allows it, **Load** or **Unload**.

At the bottom of the list, **Refresh the list** rereads the available models. When the server provides it, a gauge there also shows the working memory used.

### Setting the thinking effort

[Choose the thinking effort in the model menu](media/help/en/chat-effort.webm)

A model that thinks first gives better answers to hard questions, but takes longer. You set how much:

1. Open the model list.
2. Click **Thinking**, under the list.
3. Choose a level in **Thinking effort**: **Auto**, **low**, **medium**, **high**.

The chosen level is shown to the right of **Thinking**. The levels offered are the ones the model accepts: some models offer others (**none**, **minimal**, **xhigh**, **max**), and the **Thinking** row does not exist for a model that does not adjust its effort. **Auto** lets the model decide.

A local model only gives its levels once it is loaded: the **Thinking** row and the `/effort` command offer them from then on, even during an answer.

During the answer, you follow the thinking and you can cut it short with **Answer now**. See [The chat](#the-chat).

### Adding your own providers

If the administrator allows it, you can use the models of an external provider (Anthropic, OpenAI and others) with your own key.

1. Open Settings › **AI models**.
2. Under **My providers**, click **Add**.
3. Choose the **Provider** and paste your **API key**. **Default model** and **Name** are optional.
4. Click **Add**, then **Test the connection**: the number of models found is shown.
5. The provider's models appear in the composer's list, in their own group.

Good to know:

- Your key is encrypted, and it is never shown again. To change it, edit the provider and enter the new one.
- **Provided by the administrator** lists the servers made available to everyone. You have nothing to set there.
- With an external provider, your messages leave your organization's network and are billed to your account with that provider. The **Free** badge flags a model with no billing.
- A model belongs to a provider: by choosing the model, you also choose the server that answers. It is not possible to send a request to the wrong provider by mistake.

### What the administrator decides

- **The models offered** and the servers that run them.
- **The servers open to your account.** If the list says **No server allowed**, your account has no access to any model and sending is blocked: ask your administrator.
- **The external providers open to accounts.** By default, none is. The **AI models** page says so: "The administrator has not opened any cloud provider to accounts". A provider that the administrator closes stays registered with you, marked **closed by the administrator**, but can no longer be used.
- **The right to load and unload** a model.

### Generation settings

The **Generation** panel sets how the model writes: its temperature, the length of its answers, its thinking, the number of tool rounds. Without any setting from you, each model keeps its own values.

[Open the generation settings from the model menu and change the temperature](media/help/en/generation-settings.webm)

1. In the composer, click the model name.
2. At the bottom of the menu, click **Generation settings…**. The panel opens on the right.
3. Enter a value in the field to change. An empty field keeps the model's value, shown grayed out.
4. Close the panel: the setting is already saved.

Your settings are saved on your account: they apply to all your chats, not only the one that is open.

The panel contains:

- **Context**: a gauge of the space used in the model's window. **Adjust** opens the compaction threshold, in Settings › **Assistant** › **Compaction** (see [The chat context](#the-chat-context)).
- **Output**: **Temperature** (the higher it is, the more varied the answers) and **Length**. **Auto** lets the application choose according to the space available; **Limit** sets a maximum in tokens.
- **Thinking**, if the model can think: the **Thinking** switch, the **Effort** and the **Thinking limit** (thinking tokens at most in each call to the model). The model's earlier thinking always goes back to it with the chat, as engines expect.
- **Tools**: **Tool rounds**, the number of calls to the model within a single answer when it uses tools.
- **Advanced**: **Top P**, **Top K**, **Min P** and **Repetition penalty**.

Good to know:

- A modified setting is marked with a dot. The arrow next to the field, **Revert to…**, gives that one setting back the model's value.
- The bottom of the panel counts the modified settings ("1 modified"). **Reset to model values** cancels them all.
- In the model menu, the **Generation settings…** row shows this number, without opening the panel.
- A setting that the chosen model's engine does not apply carries the note "Not applied by…": it is ignored when sending.
- When a long task stops on "Turn budget reached", **Resume**, in the banner, restarts it; increase **Tool rounds** for the rest.
- This panel and the [MCP](#tools-and-the-mcp-panel) panel take the same place: opening one closes the other.

### Getting the most out of it

- **Match the model to the task.** A light model to rephrase or summarize, a model that thinks to analyze, plan or write code.
- **Raise the effort for a hard question, lower it for a simple task.** **high** improves long chains of reasoning; **low** makes answers faster.
- **Ask for a second opinion.** Change the model, then click **Regenerate the answer** under the last answer: the same question is put to the new model.
- **Many models?** Beyond six, a **Find a model** field appears at the top of the list. It searches the model name and the server name.
- **Change the model without leaving the composer.** `/model` followed by a few letters finds a model, `/effort` sets its thinking effort.
- **Everything works from the keyboard.** In the list, `↑` and `↓` move from one model to another, `Enter` chooses, `→` opens the model's actions or the **Thinking** menu, `Esc` closes.
- **A model that is Available but not Loaded** will answer after a loading time. If you have the right, **Load** prepares it while you write.

### How it works

A model has to be loaded in memory on its server before it answers: the first message sent to an **Available** model is therefore slower than the following ones. Loading and unloading weigh on the server that everyone shares, which is why this right can be reserved.

The size of the working memory is counted in tokens, pieces of words. "32 k" means about 32,000 tokens, for the whole chat: your messages, the answers, the attached files and the tool results.

# Help

## Keyboard shortcuts

<!-- help: shortcuts -->

The whole application can be driven from the keyboard. This page gathers the useful keys, screen by screen. On macOS, replace `Ctrl` with `Cmd`.

### The essentials

These keys work everywhere in the application.

| Key                | Effect                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `Ctrl+Shift+O`     | New chat, as long as no window is open. In the code editor, this combination opens **Go to symbol** |
| `Esc`              | Closes, in order: a confirmation request, a menu, a window, a panel, then the open page             |
| `Esc`              | Also stops dictation and reading aloud                                                              |
| `Tab`, `Shift+Tab` | Moves to the next or previous element. In a window, the tab order stays inside the window           |

### In the composer

| Key                                            | Effect                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Enter`                                        | Send. During an answer, `Enter` inserts a line break: send once the answer is finished          |
| `Shift+Enter`                                  | Insert a line break                                                                             |
| `/` at the start of the input or after a space | Open the command menu                                                                           |
| `@`                                            | Choose a file from the sandbox                                                                  |
| `↑` `↓`                                        | Move through the `/` command menu or the `@` file list                                          |
| `Enter`                                        | Confirm the chosen line                                                                         |
| `Space`                                        | Tick or untick a box of the `/` menu; the list stays open                                       |
| `Tab`                                          | Complete the chosen line without running it (`/` menu)                                          |
| `Esc`                                          | Close the menu. In the list of a command, the command is cleared; the rest of the message stays |

### In a chat

| Key                       | Effect                                           |
| ------------------------- | ------------------------------------------------ |
| `Ctrl+Enter`              | Send the message you are correcting              |
| `Esc`                     | Cancel the correction                            |
| Double-click on the title | Rename the chat; `Enter` confirms, `Esc` cancels |
| `F2`                      | Rename, when the **Chat** menu is open           |
| `Enter`                   | In the chat search: next result                  |
| `Shift+Enter`             | In the chat search: previous result              |
| `←` `→`                   | In the image viewer: previous or next image      |

### In the menus

These keys apply to all the menus: **+**, **More**, the account menu, the **Chat** menu, the model list.

| Key                | Effect                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------- |
| `↑` `↓`            | Previous or next row                                                                    |
| `Home`, `End`      | First or last row                                                                       |
| `Enter` or `Space` | Choose                                                                                  |
| `→`                | Open a submenu: **Skills**, **Prompts**, **Templates**, **Thinking**, a model's actions |
| `←` or `Esc`       | Close the submenu                                                                       |

### In the help

| Key     | Effect                                                |
| ------- | ----------------------------------------------------- |
| `Enter` | In **Search the help**: opens the first section found |
| `Esc`   | Closes the help                                       |

### In the code editor

`Ctrl+/` shows this list in the editor itself, when the cursor is not in the code.

#### Moving around

| Key              | Effect                                             |
| ---------------- | -------------------------------------------------- |
| `Ctrl+P`         | Open a file by its name, most recent first         |
| `Ctrl+Shift+F`   | Search in the content of files                     |
| `Alt+L`          | Show the open file in the tree                     |
| `Alt+←`, `Alt+→` | Previous position, next position (except on macOS) |
| `Ctrl+G`         | Go to a line                                       |
| `Ctrl+Shift+O`   | Go to a symbol in the file                         |
| `F12`            | Go to the definition                               |

#### Writing

| Key           | Effect                                                        |
| ------------- | ------------------------------------------------------------- |
| `Ctrl+S`      | Save the file                                                 |
| `Ctrl+Alt+S`  | Save all                                                      |
| `Shift+Alt+F` | Format the document                                           |
| `Alt+\`       | Ask the assistant for a completion                            |
| `Ctrl+F`      | Search in the file                                            |
| `Ctrl+H`      | Search and replace                                            |
| `Ctrl+D`      | Select the next occurrence (multiple cursors)                 |
| `Alt+Click`   | Add a cursor                                                  |
| `Ctrl+/`      | Comment or uncomment the line, when the cursor is in the code |

#### Tabs, panels and the file tree

| Key                          | Effect                                            |
| ---------------------------- | ------------------------------------------------- |
| `Alt+W`                      | Close the tab                                     |
| `Alt+PageDown`, `Alt+PageUp` | Next tab, previous tab                            |
| `Ctrl+Shift+T`               | Reopen the last closed tab                        |
| Middle click                 | Close the tab                                     |
| `Ctrl+B`                     | Show or hide the file tree                        |
| ``Ctrl+` ``                  | Show or hide the terminal                         |
| `Ctrl+Shift+P`               | The editor's command palette                      |
| `↑` `↓`                      | In the tree: previous or next row                 |
| `→` `←`                      | In the tree: open or close the folder             |
| `Ctrl+Click`, `Shift+Click`  | In the tree: add to the selection, select a range |
| `F2`, `Delete`               | In the tree: rename, delete                       |

See [The sandbox and the code editor](#the-sandbox-and-the-code-editor) and [The terminal](#the-terminal).

### Getting the most out of it

- **Hover over a button**: its name appears, with its shortcut when it has one. This is the quickest way to learn new ones.
- **Commands replace many clicks.** `/settings`, `/help`, `/usage`, `/memory` open their screen without leaving the keyboard. The full list is in [The chat](#the-chat).
- **The + menu recalls the command** of each feature, to the right of its name: `/skills`, `/prompt`, `/template`, `/plan`, `/compact`.
- **Pressing `Esc` several times in a row** takes you back to the chat from anywhere, closing only what is open.
- **In the editor, tabs close with `Alt+W`**, not with `Ctrl+W`: the latter closes the browser tab.
- **During an answer, write what comes next**: `Enter` inserts a line break while the assistant is writing; send when it has finished.

### How it works

Browsers keep many combinations for themselves: `Ctrl+N`, `Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`. A web page cannot take them over. The application therefore only uses combinations that work in all browsers, which explains `Ctrl+Shift+O` for a new chat and the `Alt` key for the editor's tabs.

## Frequently asked questions

<!-- help: faq -->

The questions that come up most often, with a short answer and a pointer to the section that gives the detail. If something is not working, see [Troubleshooting](#troubleshooting) instead.

### The essentials

#### Does my data leave my network?

No, not by default. The model, your files and your chats stay on your organization's server. There are three exceptions, all explicitly opened:

- an **external model provider**, added by the administrator or by you with your key: your messages are then sent to it;
- a **browsing tool** that the assistant uses to visit a site: it is the server that visits the site, not your workstation;
- a **network access** granted to your sandbox by the administrator.

#### The assistant is wrong or makes things up. What can I do?

1. **Give it the source.** Attach the file with **+**, or mention it with `@`: it reads it instead of guessing its content. See [The chat](#the-chat).
2. **Let it check.** With tools turned on, it can read a file or run a command instead of guessing. See [Tools and the MCP panel](#tools-and-the-mcp-panel).
3. **Make it think more.** In the model menu, set **Thinking** to **high**. See [Models and providers](#models-and-providers).
4. **Correct the question** with **Edit and resend** rather than adding a message: a wrong answer left in the thread influences the following ones.

#### I reloaded the page during an answer. Is it lost?

No. The answer keeps being written on the server, and the page catches up with it when it reopens. You can also write what comes next while it is being written: see [The chat](#the-chat).

### Models and answers

#### Can I change model during a chat?

Yes: the model chosen in the composer answers from your next message. See [Models and providers](#models-and-providers), which also explains why the first answer of an **Available** model is slower.

#### The Continue button does not appear, or the thinking of an old answer has disappeared

After a stop during the thinking, there is nothing to continue: click **Regenerate the answer**. The thinking itself is not saved with the chat. See [The chat](#the-chat).

#### Are my settings kept?

- **The thinking effort and the generation settings** are saved with your account: you find them on another workstation.
- **The chosen model** is remembered by your browser: on another workstation, choose it again.
- **The system prompt** (Settings › **Chat** › **Chat**) is permanent and applies to all your chats.

#### How do I know what I am consuming?

Under each answer, a line shows the duration, the speed, the thinking tokens and the share reread from the cache. Leave the pointer on it for the detail of input and output. For an overview over 1, 7, 30 or 90 days, open Settings › **My account** › **Usage**, or type `/usage`.

### Chats and tools

#### A chat has disappeared

It is probably archived: beyond the number of chats set by the administrator, the ones used longest ago go to Settings › **Tools and data** › **Archives**. The search in the sidebar finds it too. Click **Restore** to bring it back. See [Managing chats](#managing-chats).

#### A tool failed. Is it a bug?

Not necessarily. A tool's error message explains how to correct it, and the assistant reads it: it often retries by itself with the right parameter. Expand the step in the thread to see what happened. See [When the assistant acts](#when-the-assistant-acts).

#### A command or a sidebar entry is missing

First check Settings › **Features** › **Modules**: **MCP**, **Images** and **Sandbox** can be turned off there. The other features depend on your installation and your rights: image generation, subagents, voice. An entry that is still missing has not been opened for your account: ask your administrator.

### Voice

#### I do not see the microphone button

Three possible reasons, in this order: the voice engine is not installed (ask your administrator); **Dictation** is unticked in Settings › **Chat** › **Voice**; or the page is not served over a secure connection (HTTPS), which browsers require for the microphone.

#### The dictation writes sentences I did not say

Speech recognition sometimes makes up text from silence or background noise. Move the microphone closer or use a headset. The dictated text is never sent without you: reread it before pressing `Enter`.

### Getting the most out of it

- **Search the help** before searching the menus: the **Search the help** field finds a word in all the sections.
- **One chat per subject.** A short thread gives more accurate and faster answers than a thread that mixes everything.
- **A question you ask often** is kept with the bookmark (**Save**) on your message, then comes back through `/prompt`. See [Prompts](#prompts).
- **Before reporting a problem**, open **About** in the account menu: the version shown will help your administrator.

## Troubleshooting

<!-- help: troubleshooting -->

What the application shows when something is wrong, what it means and what you can do. Most incidents are solved by waiting a few seconds, trying again or opening a new chat.

### The essentials

1. **Read the message.** The application states the cause in a few words and offers the right button: **Continue**, **Resume**, **Retry** or **New chat**.
2. **Wait a moment, then try again.** A network outage or a server restart usually recovers by itself.
3. **Reload the page** if the screen stays frozen. Your chats are saved on the server: you lose nothing.
4. **If the problem persists, tell your administrator**, with the items listed at the end of this section.

### Connection and session

#### "Incorrect username or password", or "Too many attempts"

Check what you typed, in particular capital letters; after several failures, sign-in is suspended for a few minutes. If you have forgotten your password, your administrator can give you a new one.

#### "Server unreachable", or "Service temporarily unavailable"

The server is not responding or is restarting. Check your network connection, wait about ten seconds and try again. Your credentials were not refused.

#### "Session expired"

Your session has reached its maximum duration, or the administrator closed it. Sign in again: your chats are intact.

#### "The server is restarting…"

A window announces it during a restart. The page reconnects by itself; wait for it to disappear before sending a message.

If answers are being written, the server lets them finish for two minutes at most: the window "Restarting in…" shows the time left. An answer still in progress at the end is interrupted; what is already written is kept.

### During an answer

#### "Reconnecting (1/2)..." stays displayed

The connection with the server has been cut. The application tries twice. If the indication persists, reload the page: the answer in progress continues on the server and reappears.

#### "Answer interrupted", or "Turn budget reached"

**Continue** completes an answer that stopped or was too long; if it is not offered, click **Regenerate the answer**. A stopped tool job ("Turn budget reached", "Time budget reached"…) is restarted with **Resume**, in its banner. See [The chat](#the-chat).

#### "Interrupted", followed by a cause

| Cause shown                                                | What to do                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **connection lost**, **server unreachable**, **timed out** | Click **Resume** (or **Retry**) once the connection is back                     |
| **model loading**                                          | Wait a few seconds, then **Resume**                                             |
| **engine busy**, **too many requests**                     | Other requests are in progress: wait, then **Resume**                           |
| **context full**                                           | The chat is too long for the model: **New chat**, or `/compact`                 |
| **access denied**, **request rejected**                    | Your account or this model does not allow this request: tell your administrator |
| **internal error**                                         | **Resume**; if the error comes back, click **Copy details** and pass it on      |

#### The answer is slow to start, or very slow

Many people are using the model at the same time, or the chosen model is heavy. Wait, or choose a lighter model. See [Models and providers](#models-and-providers).

#### "No server allowed"

Your account has no access to any model, and the send button is blocked. Ask your administrator.

#### A model is marked "Failed", or its server "Unreachable"

The model could not be loaded, or its server is not responding. Click **Retry** next to the server name, or choose another model. If it lasts, tell your administrator.

#### The assistant does not follow my instructions

A **System prompt** that is too long, or contradicted by the start of the chat, is followed poorly. Shorten it in Settings › **Chat** › **Chat**, then open a new chat.

### Files, tools and sandbox

#### The @ list is empty, or an attached file is refused

The `@` list shows the files of your sandbox: it is empty if the sandbox is not available. An attached file is refused beyond the limits given in [Attaching a file](#the-chat).

#### A command fails with "could not resolve host", or the assistant says it has no network

Your sandbox only has the network access that its profile allows. When several profiles are offered to you, choose another one on the **Network** row of Settings › **Tools and data** › **Sandbox**: it applies at once. Otherwise, ask your administrator to open the destination.

#### A server preview shows a connection error

The service you started in the sandbox is not listening on that port, or it answers in HTTPS: the preview expects plain HTTP. Check that it is really started. See [The sandbox and the code editor](#the-sandbox-and-the-code-editor).

#### The editor stays frozen

Close the **Sandbox** panel, then reopen it. If that is not enough, reload the page.

#### An MCP server is in error

The server does not start or no longer responds. For a server you added, check its address; for a shared server, tell your administrator. See [Tools and the MCP panel](#tools-and-the-mcp-panel).

### Voice

#### Dictation stops by itself

The application says so: the dictation engine no longer responds, or the tab was hidden. Restart the dictation with a click on the microphone. If the microphone does not appear at all, see [Frequently asked questions](#frequently-asked-questions).

### Getting the most out of it

- **Prefer Continue to Regenerate** when an answer was cut off: the text already written is kept.
- **A chat that is filling up is best treated early.** `/compact` summarizes the start of the thread; one new chat per subject avoids getting there. See [The chat context](#the-chat-context).

### What to pass on to your administrator

For a problem that persists, give them what they need to find the incident:

- the time, and the title of the chat concerned;
- what you were doing, and the message shown;
- the text obtained with **Copy details**, if it is offered;
- the version of the application, read in **About**.

Each request leaves a trace on the server side: with these items, the administrator can reconstruct precisely what happened.
