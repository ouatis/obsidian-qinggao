# Contributing to Faircopy

Issues and pull requests are welcome in English or Simplified Chinese.

Faircopy follows **Desk over panel**: quiet CJK-aware Markdown formatting and writing helpers with opinionated defaults, no floating toolbars or side panels, and a minimal settings page. Before adding new settings, commands, or formatting toggles, open an issue to discuss scope.

## Reporting issues

Include your Obsidian version, operating system, IME/input method (for typing issues), reproduction steps, and a minimal Markdown snippet showing the expected vs. actual output. For security concerns, see [SECURITY.md](./SECURITY.md).

## Development setup

Requires Node.js 22+.

```bash
npm ci
npm run verify
```

`npm run verify` runs the dependency audit, README checks, ESLint (`eslint-plugin-obsidianmd`), engine tests, production build, and bundle smoke tests. Keep changes passing `npm run verify` before opening a pull request.

## Boundaries and review expectations

- Read [AGENTS.md](./AGENTS.md) and [REVIEW.md](./REVIEW.md) before modifying formatting rules or keyboard handlers.
- Do not intercept native navigation keys (`ArrowLeft`, `Home`, `Mod-a`) or reintroduce removed features (`tableSort`, `autoFormatOnType`).
- Keep `src/strings.js` and `README.md` / `README.zh-CN.md` / `README.ja.md` in sync, and never commit `main.js`, `dist/`, `data.json`, or vault-specific paths.

## License

Contributions are licensed under the MIT License (see [LICENSE](./LICENSE)).
