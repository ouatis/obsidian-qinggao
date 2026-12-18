# Review instructions

Failure in this repo means reintroducing removed features (`tableSort`, `autoFormatOnType`), intercepting native navigation keys (`ArrowLeft`, `Home`, `Mod-a`), silently rewriting files without confirmation/atomic write, expanding settings beyond the single-page 8-option design, leaking private vault names/paths in examples, or desyncing en/zh-CN UI strings and READMEs. Treat any of those as **Important**.

- Every claim about behavior must cite an exact file path and line number.
- If a formatting or IME/punctuation bug applies across multiple Markdown constructs, flag the pattern so every rule in `src/engine.js` / `src/typing.js` gets fixed.
- Verify Frontmatter tidying and English Title Case remain opt-in (off by default).
- Skip `package-lock.json`, minified bundle diff noise, and anything `npm run verify` already enforces.
- Style and naming suggestions are a **Nit**. Report five of those at most.
