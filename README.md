# ZenoThistle

[![Licence](https://img.shields.io/badge/licence-Apache%202.0-blue.svg)](LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows-lightgrey.svg)](#download-and-install) [![Python](https://img.shields.io/badge/python-3.10%2B-blue.svg)](#requirements-from-source) [![Release](https://img.shields.io/github/v/release/Akinfiresoye-Victor/ZenoThistle)](https://github.com/Akinfiresoye-Victor/ZenoThistle/releases)


ZenoThistle is a desktop AI assistant powered by a Python runtime and a React, TypeScript, and Vite interface. The desktop window runs through `pywebview`, connecting a modern workspace directly to native Python tools on your computer.

The app supports both cloud AI providers and local models through Ollama. While the desktop app itself runs locally on your machine, requests sent to cloud providers are processed by the provider you configure. See [Privacy and data locations](#privacy-and-data-locations) for details.

---

## Core architecture

ZenoThistle is built around three coordinated layers that handle planning, safety, and verification:

- **Thistle (Orchestrator):** Coordinates conversations and breaks down requests, delegating simple to complex tasks to separate **Buds** (sub-agents) working in dedicated task workspaces.
- **Orchid (Protection layer):** Enforces safeguards, file-path validation, command checks, and permission rules so the AI does not accidentally break or overwrite parts of your codebase.
- **Gladiolus (Testing layer):** Tests Python scripts, tools, and generated outputs before relying on them, to catch problems early.

```text
+-------------------------------------------------------------------+
|                           User Interface                          |
|                    (React + TypeScript + Vite)                    |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|                        Thistle Orchestrator                       |
|            (Plans tasks, manages context and memory)              |
+-----------------+-------------------------------+-----------------+
                  |                               |
                  v                               v
        +------------------+            +------------------+
        |   Bud (Sub-Agent)|            |   Bud (Sub-Agent)|
        |  Task Workspace  |            |  Task Workspace  |
        +--------+---------+            +--------+---------+
                 |                               |
                 +---------------+---------------+
                                 |
                                 v
                +---------------------------------+
                |       Orchid (Protection)       |
                |  Permissions, path validation,  |
                |    command checks, approvals    |
                +----------------+----------------+
                                 |
                                 v
                +---------------------------------+
                |       Gladiolus (Testing)       |
                |   Tests scripts, custom tools,  |
                |     and code compatibility      |
                +---------------------------------+
```

---

## Features and preview

### Themes and personalization

Personalize your workspace with six built-in themes: **Dark**, **Snow**, **Grey**, **Abyss**, **Forest**, and **Violet**. Each theme updates the environment, colors, and atmosphere across the app. You can also adjust text size, accent colors, custom panel colors, and performance mode inside **Settings**.

![Explore Diverse Themes](docs/images/themes-overview.jpeg)

### Chat and agent tasks

Stream conversations, attach files or screenshots, choose a reasoning level (`Auto`, `Basic`, `Medium`, or `Expert`), and run multi-step agent tasks. Thistle routes requests to the right tools automatically, or you can manually attach a specific tool in chat. Longer agent tasks run inside separate task workspaces so your main files stay organized.

![Chat and Agent Tasks](docs/images/chat_agent.jpeg)

### Projects

Group related conversations, instructions, and reference documents into dedicated projects. Each project keeps its own linked chats, custom instructions, dedicated project memory, and indexed files so responses stay grounded in the right context.

![Projects and Context Workspaces](docs/images/project.jpeg)

### Study, workspace, memory, and mascot

- **Study:** Open documents side by side with a chat window where you can talk with the agent while it references the file you have open. Study also includes practice quizzes, timed exams, flashcards, summaries, mind maps, a scratchpad, study statistics, a study timer, and focus mode.
- **Workspace and files:** Browse, create, rename, edit, and organize files inside your workspace using built-in viewers for code, text, Markdown, PDF, DOCX, spreadsheets, images, media, and archives. You can change the default workspace folder anytime in **Settings**.
- **Memory:** Maintain long-term memory across organized lobes (personal profile, career and work, projects, preferences, and custom instructions). You can also import an existing profile from another AI assistant.
- **Mascot:** Customize **Bud**, your desktop mascot, with different colors, eye styles, outfits, animation previews, and saved outfit slots.

![Study, Workspace, Memory, and Mascot](docs/images/study-workspace-memory.jpeg)

### Settings, AI providers, and tools

- **Cloud AI providers:** Add API keys for **Gemini**, **Anthropic Claude**, **OpenRouter**, **OpenAI**, and **Groq** directly in **Settings**.
- **Local models with Ollama:** You do not need to install models before opening the app. In **Settings**, start the Ollama service, connect to it, and view any models already on your machine. If you do not have any models yet, you can browse available models and download them directly inside ZenoThistle. Downloads run safely in the background and support downloading multiple models at once.
- **Built-in and custom tools:** Browse registered tools across categories including browser automation, database, desktop control, files and documents, Python, web research, screen, clipboard, and system operations. When you add a custom Python tool, **Gladiolus** and **Orchid** test it first and adapt it to fit Thistle's codebase. Note that very large custom tools may occasionally hit a testing timeout error.

![Settings, AI Providers, and Tools](docs/images/settings-tools.jpeg)

---

## Download and install

Download the latest packaged build as a ZIP file:

- **Download:** https://github.com/Akinfiresoye-Victor/ZenoThistle/releases/download/v0.1.0/ZenoThistle-windows-x86_64.zip

Extract the ZIP archive to a folder on your computer and launch the ZenoThistle executable inside.

---

## Requirements (from source)

If you want to preview, develop, or build ZenoThistle from source:

- **Python 3.10** or newer.
- **Node.js 20.19** or newer (or **22.12** or newer) and `npm`. These versions match the Vite version in the project lockfile.
- A desktop webview runtime supported by `pywebview`. Windows uses Microsoft Edge WebView2; macOS and Linux require their platform webview dependencies.
- For cloud models, an API key from a supported provider. For local models, Ollama can be connected and managed directly from **Settings**.

---

## Build, install, or update from source

The `install.py` script handles building the frontend, packaging the desktop app, and installing or updating it for you:

```bash
python install.py
```

When you run `python install.py` for the first time:

1. A dialogue appears in the terminal asking where you want to install ZenoThistle.
2. Select the option to navigate to your install location.
3. A folder selection window opens so you can choose where on your system to install the app.
4. `install.py` automatically builds the interface (including `npm run build`), packages the app, and installs it to that location.

If ZenoThistle is already installed, running `python install.py` again automatically detects the existing installation and updates it without losing your memory, settings, or files. Close the app before running an update.

Run `python install.py --help` to view additional options.

### Preview or run in the CLI

To preview the app directly from source or run it in the CLI without packaging it:

#### Windows PowerShell

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm ci
npm run build
python main.py
```

If PowerShell blocks script activation, use Command Prompt's `.venv\Scripts\activate.bat`, or call `.venv\Scripts\python.exe` directly for Python commands.

#### macOS or Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
npm run build
python main.py
```

The root `main.py` launcher automatically uses `.venv` when it exists. On Windows, `run_zeno.bat` starts the app without a console window, while `run_zeno_debug.bat` keeps a console open for diagnostics.

---

## Configure AI

You can configure cloud providers and local models directly inside the app under **Settings**:

- **Cloud APIs:** Paste your provider keys in **Settings**. Alternatively, copy `zeno/.env.example` to `zeno/.env` and replace the placeholder values with your real keys. Keep API keys private and never commit `.env` files to version control.
- **Ollama (local):** Open **Settings**, switch to **Connect to Ollama (Local)**, start the service, and connect. The default local address is `http://127.0.0.1:11434`. From there, you can pick an installed model or browse and download new ones in the background.

---

## Privacy and data locations

ZenoThistle runs as a local desktop application, but cloud model requests are sent to whichever provider you select. When using a cloud provider, your prompts, context, and attached files are processed by that provider. With Ollama, requests are sent to the configured Ollama host (your own computer by default).

On Windows, application data is stored across the following locations:

- **Inside the project (`zeno/`):** Runtime state such as safety and action logs, chat history, permissions, memory, screenshots, and configuration. Study data may also live here if no user-profile study store exists, and older project data may exist under `zeno/projects/`.
- **`%APPDATA%\ZenoThistle\`:** App logs, user-level environment file, project database and data, custom tools, and potentially study data.
- **`%USERPROFILE%\.zenothistle\webview\`:** Persistent webview storage.
- **`%USERPROFILE%\Documents\ZenoWorkspace\`:** The default workspace for files and agent sessions. You can change this path anytime in **Settings**.

Some runtime paths inside the source tree are ignored by `zeno/.gitignore`; ignored files remain unencrypted on disk. Do not store sensitive secrets in project files you plan to share. On macOS and Linux, the app follows each platform's standard user-data directory conventions.

---

## Development and checks

From the project root:

```bash
npm run lint
npm run build
```

`npm run lint` runs the TypeScript compiler check without emitting files. Python tests live in `tests/`. If `pytest` is not installed yet, install it and run the test suite:

```bash
python -m pip install pytest
python -m pytest
```

To build only the packaged desktop output (written to `dist/ZenoThistle/`) without running the installer:

```bash
npm run build
python build_desktop.py
```

---

## Project layout

```text
main.py                    Source launcher and CLI entry point
install.py                 Build, install, and update helper
build_desktop.py           PyInstaller packaging script
package.json               Frontend scripts and dependencies
requirements.txt           Python dependencies
docs/images/               README showcase screenshots
src/                       React and TypeScript interface
  pages/                   Chat, Projects, Study, Files, Tools, Memory, Mascot, Settings, Help
  components/              Layout, viewers, study tools, settings, and mascot components
  services/                Frontend-to-Python bridge clients
packages/shared/           Shared TypeScript types and provider utilities
tests/                     Python test suite
zeno/                      Python application, API bridge, tools, projects, and safety modules
```

---


## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE).


---

## Known problems

- **Local models (Ollama) have had limited testing.** The connection works, but the development machine is not powerful enough to test many models, larger models, or long agent tasks. Speed and quality depend on your hardware and the model you choose. If you try it, please open an issue with your model, RAM, graphics card, and what happened.
- **Large custom tools may time out during testing.** Very large tools can hit a testing timeout when you add them.
> Tested on Windows 11. macOS and Linux should work from source, but are not yet fully tested. Please report any problems in Issues.

## Safety

ZenoThistle can create and edit files and run commands on your computer. Orchid adds permission and command checks, but no safety layer catches everything. Read approval requests carefully and back up important files.


---
## Version 0.1.0 and contributing

ZenoThistle is currently at version 0.1.0, an early release.. You may run into occasional bugs or rough edges while features continue to mature. Bug reports, suggestions, and open-source contributions are welcome. Feel free to open an issue or submit a pull request if you want to help improve the app.