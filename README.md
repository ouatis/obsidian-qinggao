<div align="center">

# Faircopy

_CJK-aware Markdown formatter and writing helper for Obsidian._

**English** | [简体中文](./README.zh-CN.md) | [日本語](./README.ja.md)

<a href="https://community.obsidian.md/plugins/qinggao"><img src="img/open-in-obsidian-button.svg" alt="Open Faircopy in Obsidian" width="150"></a>

<p>
  <img src="https://img.shields.io/github/v/release/ouatis/obsidian-qinggao?style=flat-square&label=version&color=ad3e32" alt="Latest release">
  <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json&query=$.qinggao.downloads&style=flat-square&logo=obsidian&logoColor=white&label=downloads&color=d0a85c&cacheSeconds=3600" alt="Gallery downloads">
  <img src="https://img.shields.io/github/license/ouatis/obsidian-qinggao?style=flat-square&label=license&color=2f6754" alt="MIT License">
  <a href="https://community.obsidian.md/plugins/qinggao"><img src="https://img.shields.io/badge/Obsidian-1.5.0%2B-d0a85c?style=flat-square&logo=obsidian&logoColor=white" alt="Obsidian 1.5.0 or newer"></a>
</p>

</div>

![Faircopy: quiet CJK-aware Markdown formatting and writing input. Concept illustration, not a plugin screenshot.](img/cover.svg)

Faircopy handles the repetitive craft of mixed CJK and Latin Markdown notes — spacing, fullwidth punctuation, headings, lists, double-width table alignment, footnotes, and quiet typing helpers — without turning your editor into a forty-toggle control panel.

English is the default interface language; Simplified Chinese activates automatically when Obsidian is set to Chinese. Works on both desktop and mobile (Obsidian 1.5.0+).

## Install

Available in the Obsidian community plugin store: enable community plugins, then **Settings → Community plugins → Browse** and search for **Faircopy**.
Or skip the search and [open it in Obsidian](obsidian://show-plugin?id=qinggao).

Manual, if you prefer: download `main.js`, `manifest.json`, and `styles.css` from the [releases page](https://github.com/ouatis/obsidian-qinggao/releases), place them in `<vault>/.obsidian/plugins/qinggao/`, then enable the plugin.

## Features

- **Opinionated formatting defaults**: CJK/Latin spacing, fullwidth punctuation cleanup, block blank lines, normalized list markers, double-width CJK table alignment, and footnote ordering work out of the box with minimal settings.
- **Quiet typing helpers**: auto-pair brackets and quotes (including IME selection wrap), CJK-aware punctuation conversion, smart multi-line paste in lists/quotes, better backspace, code-block indentation, and typing-only digit-letter spacing with exceptions.
- **Honest boundaries**: frontmatter organization, English heading Title Case, and removing spaces between CJK characters stay off by default; heading, quote, list, and task markers always keep the space after them; batch formatting asks for confirmation and writes atomically via `vault.process`; navigation keys (`ArrowLeft`, `Home`, `Mod-a`) are never hijacked.

## Commands

Core commands live in the command palette (no default hotkeys):

- **Format current note** / **Format selection** / **Format tables in current note**
- **Format current folder** / **Format entire vault** / **Ignore or unignore current file / folder**
- **Organize frontmatter** / **Paste as plain text**
- **Demote heading level (H1 → H2)** / **Promote heading level (H2 → H1)**
- **Move list item up** / **Move list item down**
- **Insert footnote or jump between reference and definition** / **Clean and renumber footnotes** / **Check footnotes for issues**

## Development

```bash
npm ci && npm run verify
npm run install:vault -- <vault-path>
```

`npm run verify` runs dependency audit, README checks, ESLint (`eslint-plugin-obsidianmd`), engine unit tests, production build, and the shipped-bundle smoke test. Conventions live in [AGENTS.md](./AGENTS.md).

## License

[MIT](LICENSE). Ribbon icon from [Phosphor Icons](https://phosphoricons.com) (MIT); third-party notices live in [NOTICE.md](NOTICE.md).

## Desk Series

Part of SigiL's **Desk Series** — quiet instruments built under [Desk over panel](https://ouatis.com/2026/11/desk-over-panel/). Each tool does one job and works independently.

[Scriptorium](https://github.com/ouatis/obsidian-scriptorium) (Obsidian reading & writing theme) · [SIGIL](https://github.com/ouatis/hugo-theme-sigil) (Minimal Hugo theme) · [Desk Lamp](https://github.com/ouatis/obsidian-desklamp) (Obsidian focus-mode plugin) · [Collate](https://github.com/ouatis/obsidian-bigao) (Obsidian side-by-side diff & merge plugin) · [Skill Switchboard](https://github.com/ouatis/obsidian-skill-switchboard) (Obsidian Agent Skills distribution plugin) · [All projects](https://ouatis.com/en/projects/) · [hi@ouatis.com](mailto:hi@ouatis.com)
