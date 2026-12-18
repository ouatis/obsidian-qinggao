# AGENTS.md — Faircopy（清稿）

Obsidian 中文 Markdown 排版与写作输入插件（`manifest.json` id `qinggao`，name `Faircopy`，`isDesktopOnly: false`）。遵循 **Desk over panel**（https://ouatis.com/2026/11/desk-over-panel/）：零悬浮工具栏/状态栏徽章/侧边面板、单页 8 项设置、原生适配中文视觉宽度与 IME 组合输入、不静默改写文件（批量格式化二次确认并原子写入，Frontmatter 整理与英文 Title Case 默认关闭）。

## 构建与验证

```bash
npm run verify        # 全链：audit:deps → lint → engine 测试 → build → bundle 冒烟
npm run install:vault # 显式安装构建产物到本地 vault（默认探测 ~/Documents/JARDIN 或 QG_VAULT）
npm run dev           # esbuild watch
```

CI 的 `verify` 以 `needs: verify` 把守 `release` 作业——**verify 不过，发版不启动**。

## 项目红线

- **不加回已砍特性**：阅读视图表头排序（`tableSort`）与打字停顿自动改写（`autoFormatOnType`）已刻意移除，不要加回来。
- **不拦截原生导航键**：`ArrowLeft`、`Home`、`Mod-a`（列表全选）不接管，避免干扰原生光标与选区。
- **命令克制**：维持核心命令集，不把细碎微操作铺满命令面板。
- **双语与隐私边界**：`README.md` / `README.zh-CN.md` 与 `src/strings.js` 保持中英同步，示例文案不得泄露真实库名或私有路径。
- **发版**：打与 `manifest.json` 一致的 tag，由 `release.yml` 构建并挂载 `dist/main.js`、`dist/manifest.json`、`dist/styles.css`。
