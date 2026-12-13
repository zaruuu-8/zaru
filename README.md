# Zaru AI

A local-first AI companion for macOS. It keeps my day, study, projects and career in one place, works on top of an Obsidian vault as its memory, and runs AI work through the Claude Code and Codex CLIs on my own subscriptions: no API keys in the app.

Built solo with Electron, React and TypeScript, with small Swift helpers for macOS (screen text, media). 190+ unit tests.

![Today screen](docs/screenshots/today.png)

> Screenshots are from the app's demo mode. All names and data in them are made up.

## What it does

- **Today.** Calendar, reminders, a deadline radar that finds dates in project notes, the night shift results, and things waiting for approval.
- **Career.** A board of applications from "found" to "offer". One button researches the role and the organization on the web, tailors the CV from a master CV note (Markdown and an A4 PDF), drafts the cover letter, a short message and answers to common questions, and builds a checklist with the deadline. A weekly scan looks for new openings by criteria kept in a note. The app never sends anything itself.
- **Study.** Subjects, classes and spaced-repetition cards made from notes.
- **Brain.** The Obsidian vault as long-term memory: search, project cards, auto-memory from conversations, imports from ChatGPT exports.
- **Night shift.** Queued tasks run overnight by agents with limited tool access and land as reports in the morning brief.
- **Voice and Telegram.** Push-to-talk with local speech recognition and neural voices, a quick bar (⌥Space) from any app, and a Telegram bot for reminders and questions from the phone.
- **Approvals.** Publishing, sending, deleting and paying always wait for a click.

![Career board](docs/screenshots/career.png)

![Application panel](docs/screenshots/career-panel.png)

## How it is built

```
apps/desktop
  electron/main        app lifecycle, windows, PDF rendering
  electron/ipc         typed IPC, every payload validated with zod
  electron/preload     the only bridge to the renderer (context isolation, no Node in the UI)
  electron/services
    engines            router over Claude Code / Codex CLIs: picks a model by task kind and complexity
    jarvis             morning brief, deadline radar, reminders, opportunity scan
    career             applications: research → tailored CV → letters → checklist
    agents, mission    agent runs, approvals queue, activity log
    study, projects    spaced repetition, project cards in the vault
    telegram, voice    bot (token in the macOS Keychain), speech in and out
  native               Swift helpers (Vision OCR, media)
  src                  React UI (features/*), demo-mode API for the browser preview
packages/shared        types and settings schema shared by main and renderer
```

Design choices:

- **The vault is the database.** Everything the user should own (projects, applications, scans, daily notes) is plain Markdown in Obsidian. App state is a small JSON file.
- **Subscriptions, not keys.** Models run through the official CLIs the user is already signed in to. Each job declares its access level (`none`, `read` with web search, `write`), a timeout and a turn limit.
- **Nothing outward-facing without approval.** Drafts, messages and posts go to an approvals queue.
- **Off by default.** Every scheduled or automatic feature is a setting that starts unchecked.

## Run it

```bash
pnpm install
pnpm dev:electron    # build and start the Electron app
pnpm dev             # UI only, in the browser, demo mode with mock data
pnpm test            # unit tests (Vitest)
```

Requires macOS (Apple Silicon), Node 20+, pnpm, and for AI features a signed-in Claude Code or Codex CLI.

## Status

A personal project I use every day, not a product. Expect rough edges and Russian UI text.
