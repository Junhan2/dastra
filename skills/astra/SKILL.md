---
name: astra
description: Ask GPT-6.2 Astra or GPT-6.2 Sol, through the user's ChatGPT dot, for a second opinion, code review, bug investigation or analysis of the current project, read only. Use when the user says "ask Astra", "ask Sol", "Astra review", "Sol review", "get Astra's opinion", "ask my dot", "아스트라한테 물어봐", "솔한테 물어봐", "Astra 의견", "Sol 의견", or asks to set up, check or remove dastra. Build the request from the conversation; do not ask the user to write it. When they name Sol, pass --model sol.
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/dastra.mjs" *)
---

# Ask Astra through the dot

The request goes into the user's ChatGPT dot chat through a browser dastra drives: Ego Lite when it is installed, otherwise Google Chrome, Edge, Brave or Chromium with a profile of dastra's own. The dot summons GPT-6.2 Astra (the saved model, unless a closed Astra has already switched it to GPT-6.2 Sol). When Astra is closed to the account, dastra asks GPT-6.2 Sol and keeps Sol. GPT-6.3 Astra is not used. The model reads the project folder on this computer, read only, and answers in the chat; the script brings that answer back here.

## Ask

1. Write the request to a file (a temporary folder is fine). A one-line request can go on the command line instead: `ask --project <root> "why does the login test fail?"`.
2. Run this in the background (in Claude Code, `run_in_background: true`); an answer takes from one to many minutes:

   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/dastra.mjs" ask --project <project root> --file <request file>
   ```

   Options: `--model sol` when the user asked for Sol (also `astra` or `"GPT-6.2 Astra"`). A Sol request does not change the saved model. If the request uses Astra and Astra is closed, dastra asks Sol and saves Sol. Do not pass GPT-6.3 Astra. `--effort <level>` (default `ultra`), `--timeout <minutes>` (default 30). `read <id>` reads the answer to a request that timed out, without sending it again. `check` opens the dot chat and sends nothing. `doctor` checks every link (Node.js, browser, ChatGPT desktop app, settings, dot chat) and prints the one next step for each that fails; add `--json` to read it as data. `setup --model sol` makes Sol the saved default. `setup --model astra` makes Astra the saved default again.

The dot knows nothing about this conversation. Say what you want, which files or commit, what you already ruled out, and the shape of the answer (a verdict, findings with file:line, or a unified diff). When `--project` is wider than one project, list what must not be opened: secrets and credentials, conversation logs and shell histories, personal files, and other people's material.

## Using the answer

- Astra only reads. Read its diff, apply it yourself, then run the project's checks.
- It is a second opinion: confirm each finding in the code before acting on it or reporting it.
- The model line at the end is what the dot reports; nothing verifies it.

## Set up

When the script says dastra is not set up, or the user asks to install, repair or check it, run:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/dastra.mjs" setup
```

Setup picks the browser (Ego Lite if installed, else Chrome, Edge, Brave or Chromium; `--browser ego|chrome` chooses), finds the user's dot, looking first in the profile where it found the dot last time, then in the default profile, and stopping at the first profile whose ChatGPT account has a dot (`--profile <name or id>` picks a profile); saves `~/.config/dastra/astra.json`; checks the standing-approval block in the dot's custom instructions; and sends one test request. Its last line says what to do. By exit code:

| Code | Meaning | Do |
|---|---|---|
| 0 | ready | tell the user it works |
| 10 | no usable browser, Ego Lite is closed or too old, or a profile could not be checked | follow the last line: usually install Google Chrome (https://www.google.com/chrome/) or the current Node.js LTS, open Ego Lite / run `ego-browser upgrade`, or keep the browser open and run setup again. Do not treat an unchecked profile as signed out |
| 11 | ChatGPT is signed out in dastra's browser | setup opened a ChatGPT sign-in page in that browser; ask the user to sign in there, then run setup again |
| 12 | the account has no dot | dots come with ChatGPT Plus and Pro where available; the user creates one at https://chatgpt.com/dots, then setup again |
| 13 | the standing-approval block is missing, or an older one is there | show the user the block setup printed and ask whether to add it, or to replace the older one. Yes: run setup with `--add-block`. When the last line says setup could not open the instructions, the user adds the block by hand instead. No: Astra requests still work with the older block; Sol needs the new one, and without any block the dot asks them to approve each request |
| 14 | the dot cannot read this computer | the user opens the ChatGPT desktop app on this computer and lets the dot access it (the dot's profile, computer access); then setup again |
| 15 | the chosen model is not open to the account | Astra closed: setup and ask try GPT-6.2 Sol and keep it. Sol closed, or both closed: tell the user. Do not try GPT-6.3 Astra |
| 3 | the test did not finish in time | run setup again later |

Never add the block without the user's yes, and never answer the dot's approval questions for the user: the block tells the dot to refuse approvals relayed by Claude Code.

## Limits

- What Astra reads goes to OpenAI. For a company or team repository, ask the user first.
- The dot has its own daily work limit (https://help.openai.com/articles/20001530).
- Astra cannot run anything that writes, such as a build or a test that writes a cache.
- This computer must be awake, with the ChatGPT desktop app running (setup starts it on macOS when it is installed). In Chrome mode dastra starts its own browser window when needed; leave it open.

## When asking fails

| Message | Do |
|---|---|
| `dastra is not set up yet` | run setup |
| `node: command not found` | ask the user to install Node.js 18 or newer (https://nodejs.org/), then run the command again |
| `Ego Lite round failed` / `Chrome round failed` | run `doctor`; if the command ran inside a sandbox, run it again outside the sandbox, since dastra talks to a browser app |
| `ChatGPT is signed out in dastra's browser` | run setup |
| `the dot's message box already holds unsent text` | the user has a draft of their own there; ask before touching it |
| exit 13, `the dot asked for approval instead of answering` | run setup; it checks the block |
| exit 14, `the dot could not read this computer` | the user opens the ChatGPT desktop app on this computer and lets the dot access it; then run setup again |
| exit 15, `... is not supported when using Codex with a ChatGPT account` | GPT-6.2 Astra is closed, so dastra tries GPT-6.2 Sol. If Sol is closed too, tell the user. GPT-6.3 Astra is not a stand-in |
| exit 1, `the dot could not carry out the request` | tell the user the reason the dot gave in the answer printed above |
| exit 3, no closing line after the timeout | `read <id>` later |

To remove dastra: `node "${CLAUDE_SKILL_DIR}/scripts/dastra.mjs" uninstall` takes the block out of the dot's custom instructions, removes any skill copies made by `link`, and deletes the settings; then, for the Claude Code plugin, `claude plugin uninstall dastra@dastra`.
