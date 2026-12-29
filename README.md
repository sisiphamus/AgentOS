<h1 align="center">AgentOS</h1>

<p align="center"><b>Replace your browser. Replace every other app.<br>One agent view, any AI account.</b></p>

<p align="center"><img src="docs/demo.webp" alt="A request is typed to Claude. It asks before it opens arxiv.org, asks again before it clicks and types there, searches, reads the paper, and saves a summary that opens in Notes" width="100%"></p>

<p align="center"><sub>A real run with Claude, filmed on Linux. Waiting is cut and typing sped up.</sub></p>

Stop switching windows. Your agents are on the left, and your browser, mail, calendar, music, notes, files and terminal open on the right, all inside one window. If you let them, your agents can read, click and type in the web apps for you.

## Get it

You need [Node 22.12 or newer](https://nodejs.org) and git.

```sh
npx github:sisiphamus/AgentOS
```

The first start downloads Electron, and the first Claude or ChatGPT agent downloads the small adapter that connects it. There is no sign up, no server of ours and no tracking. To change the code, clone it, then `npm install` and `npm start`.

## Bring any AI account

**A subscription you already pay for.** AgentOS finds the tools on your computer and uses the account they are signed in to: Claude (Claude Code), ChatGPT (Codex), Gemini (Gemini CLI), Grok (Grok Build) and OpenCode. If one is missing, Settings helps you install it.

**An API key.** OpenAI, Anthropic, Google, xAI, OpenRouter, or any address that speaks the OpenAI chat format. Keys are encrypted with your computer's keychain, and are not saved on a computer that has none.

**No account at all.** Run a model on your own computer with Ollama.

**Any other agent.** If it speaks the [Agent Client Protocol](https://agentclientprotocol.com), type its command in Settings.

Several agents can work at once, on the same account or on different ones.

## The apps

- **Browser** with tabs, downloads and search. It keeps you signed in.
- **Mail, Calendar and Music** start as Gmail, Google Calendar and YouTube Music. Google's sign in page lets AgentOS in as far as asking for your account. Nobody has signed all the way in yet, so it may still be blocked. Remove them and add the ones you use.
- **Notes** are Markdown files in a folder you choose. An Obsidian vault works.
- **Files and Terminal** are built in.
- **Anything else with a website** becomes an app of its own: add its name and address in Settings.

## Let the agents use them

Agents can't use the web apps until you turn that on in Settings. Once it is on, an agent asks before it reads a site, and asks again before it clicks or types there. You can say yes for the whole chat, but buttons that say things like Send, Delete or Buy, and pressing Enter outside a search box, are asked about every time. It knows those buttons by their English words, so it can miss one. If a page leads to another site, it asks about that one too. AgentOS stops it from typing into password fields.

None of this covers the files and commands on your computer, which each agent's own permissions control. An agent runs as you. If you let it run any command without asking, it can reach whatever you can, including the files where AgentOS keeps you signed in.

An agent that can click in your mail can send mail. A web page can also try to trick an agent with text written for it, so read each question before you say yes.

## Keys

`Ctrl K` find anything · `Ctrl N` new agent · `Ctrl 1` to `9` apps · `Ctrl T` new tab · `Ctrl W` close the tab or app · `Ctrl L` address · `Ctrl F` find in the page · `Ctrl Shift F` full width (`Cmd` on a Mac)

## What has been tested

This is version 0.1, used on Linux. Claude, ChatGPT, Grok and OpenCode have each finished real work in it. Gemini starts, but has not been tried with a signed in account. API keys have only been tested against a pretend provider. Nobody has run it on a Mac or on Windows yet.

If something breaks, [open an issue](https://github.com/sisiphamus/AgentOS/issues).

```sh
npm test          # agents, accounts, files
npm run test:app  # drives the real window
npm run pack      # builds the downloads for your system
```

## How it works

A small [Electron](https://www.electronjs.org) app in plain JavaScript with no build step. Agents that run on a subscription are programs of their own, and AgentOS talks to all of them over the Agent Client Protocol. For an API key it runs a small agent of its own. The web apps are real web pages, kept away from the part of AgentOS that can touch your computer.

Good places to start reading: [`bridge.js`](src/main/bridge.js) is the tools an agent gets and when it must ask, [`page.js`](src/main/page.js) is what those tools do inside a page, and [`agents.js`](src/main/agents.js) runs the agents.

MIT license.
