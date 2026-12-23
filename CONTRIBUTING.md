# Contributing to ZenoThistle

Thanks for wanting to help. Bug reports, ideas, testing and code are all welcome.

## Report a bug or suggest an idea
Search the existing issues first. If it isn't there, open a new one and include:
- What you did, what you expected and what happened
- Your operating system and ZenoThistle version
- Your AI provider or Ollama model

Remove API keys and personal data from logs and screenshots.
For security problems, follow [SECURITY.md](SECURITY.md) instead.

## Set up the project
1. Fork this repository and clone your fork.
2. Follow [Preview or run in the CLI](README.md#preview-or-run-in-the-cli).
3. Create a branch: `git checkout -b fix-short-description`

## Before you send a pull request
Run these from the project root:

```bash
npm run lint
npm run build
python -m pip install pytest
python -m pytest
```

## Pull requests
- Keep each pull request to one change.
- Explain what you changed, why, and how you tested it.
- For big features, open an issue first so we can agree on the idea.
- Never commit API keys, `.env` files, chat history or logs.
- Changes to Orchid, permissions or command execution get extra review.

## License
Your contributions are licensed under the Apache License 2.0, like the rest of the project.