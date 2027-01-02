<div align="center">

# Faircopy

_CJK と欧文の混植 Markdown を静かに整える、控えめな Obsidian 整形・入力プラグイン。_

[English](./README.md) | [简体中文](./README.zh-CN.md) | **日本語**

<a href="https://community.obsidian.md/plugins/qinggao"><img src="img/open-in-obsidian-button.svg" alt="Obsidian で Faircopy を開く" width="150"></a>

<p>
  <img src="https://img.shields.io/github/v/release/ouatis/obsidian-qinggao?style=flat-square&label=version&color=ad3e32" alt="Latest release">
  <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json&query=$.qinggao.downloads&style=flat-square&logo=obsidian&logoColor=white&label=downloads&color=d0a85c&cacheSeconds=3600" alt="Gallery downloads">
  <img src="https://img.shields.io/github/license/ouatis/obsidian-qinggao?style=flat-square&label=license&color=2f6754" alt="MIT License">
  <a href="https://community.obsidian.md/plugins/qinggao"><img src="https://img.shields.io/badge/Obsidian-1.5.0%2B-d0a85c?style=flat-square&logo=obsidian&logoColor=white" alt="Obsidian 1.5.0 or newer"></a>
</p>

</div>

![Faircopy（清稿）：日中英混植の控えめな Markdown 整形と執筆入力。概念イラスト（プラグインのスクリーンショットではありません）。](img/cover.svg)

Faircopy（清稿）は、CJK と欧文が混じる Markdown ノートの細かな手作業——文字間スペース、全角約物、見出し・段落の空行、リスト、全角幅を考慮したテーブル整列、脚注、そして控えめな入力補助——を、控えめな設定のまま引き受けるプラグインです。

UI 言語は英語がデフォルトで、Obsidian の言語が中国語のときは自動で簡体字中国語に切り替わります。デスクトップ版・モバイル版のどちらでも動作します（Obsidian 1.5.0 以上）。

## インストール

Obsidian 公式コミュニティプラグインから導入できます。**設定 → コミュニティプラグイン → 参照** で **Faircopy** を検索するか、[Obsidian で開く](obsidian://show-plugin?id=qinggao) から直接開けます。

手動で入れる場合は、[リリースページ](https://github.com/ouatis/obsidian-qinggao/releases) から `main.js`、`manifest.json`、`styles.css` をダウンロードし、`<vault>/.obsidian/plugins/qinggao/` に配置して有効化してください。

## 特徴

- **立場のあるデフォルト設計**：CJK／欧文間のスペース、全角約物の整理、ブロック間の空行、リスト記号の統一、CJK 全角幅対応のテーブル整列、脚注の番号振り直しを最小限の設定でそのまま使えます。
- **静かな入力補助**：括弧・引用符の自動ペア補完（IME 選択範囲ラップ対応）、CJK 直後の半角約物変換、リストや引用内でのスマート貼り付け、改善された Backspace、コードブロック内のインデント、入力時のみ働く数字・英字間スペースを備えます。
- **誠実な境界**：Frontmatter 整理、英語見出しの Title Case、CJK 文字間スペース削除はデフォルトでオフ。見出し・引用・リスト・タスク記号の直後のスペースは常に保持し、一括整形前には確認ダイアログを出して `vault.process` でアトミックに書き込みます。`ArrowLeft`、`Home`、`Mod-a` などの標準ナビゲーション・選択キーは奪いません。

## コマンド

主な 16 コマンドはコマンドパレットから呼び出せます（デフォルトのショートカットキーは未割り当て。UI は英語／簡体字中国語のため、英語環境では括弧内の名前で検索できます）：

- **現在のノートを整形**（`Format current note`） / **選択範囲を整形**（`Format selection`） / **現在のノートのテーブルを整形**（`Format tables in current note`）
- **現在のフォルダを整形**（`Format current folder`） / **保管庫全体を整形**（`Format entire vault`） / **現在のファイルを除外・除外解除**（`Ignore or unignore current file`） / **現在のフォルダを除外・除外解除**（`Ignore or unignore current folder`）
- **Frontmatter を整理**（`Organize frontmatter`） / **プレーンテキストとして貼り付け**（`Paste as plain text`）
- **見出しレベルを下げる（H1 → H2）**（`Demote heading level (H1 → H2)`） / **見出しレベルを上げる（H2 → H1）**（`Promote heading level (H2 → H1)`）
- **リスト項目を上へ移動**（`Move list item up`） / **リスト項目を下へ移動**（`Move list item down`）
- **脚注を挿入・参照と定義の間を移動**（`Insert footnote or jump between reference and definition`） / **脚注を整理して番号を振り直す**（`Clean and renumber footnotes`） / **脚注の問題をチェック**（`Check footnotes for issues`）

## 開発

```bash
npm ci && npm run verify
npm run install:vault -- <vault-path>
```

`npm run verify` は依存監査、README チェック、ESLint（`eslint-plugin-obsidianmd`）、テキスト整形エンジンの単体テスト、本番ビルド、配布バンドルのスモークテストを一括実行します。規約は [AGENTS.md](./AGENTS.md) にまとめています。

## ライセンス

[MIT](LICENSE)。リボンアイコンは [Phosphor Icons](https://phosphoricons.com)（MIT）を使用しています。サードパーティ表記は [NOTICE.md](NOTICE.md) を参照してください。

## デスクシリーズ

SigiL の**デスクシリーズ**の一部です。[Desk over panel](https://ouatis.com/2026/11/desk-over-panel/)（英語）の設計思想に沿い、いずれも単体で動作します。

[Scriptorium](https://github.com/ouatis/obsidian-scriptorium)（Obsidian 長文テーマ） · [SIGIL](https://github.com/ouatis/hugo-theme-sigil)（ミニマルな Hugo テーマ） · [Desk Lamp](https://github.com/ouatis/obsidian-desklamp)（Obsidian 執筆フォーカスプラグイン） · [Collate](https://github.com/ouatis/obsidian-bigao)（Obsidian 分割校正プラグイン） · [Skill Switchboard](https://github.com/ouatis/obsidian-skill-switchboard)（Obsidian スキル管理・配布プラグイン） · [プロジェクト一覧](https://ouatis.com/ja/projects/) · [hi@ouatis.com](mailto:hi@ouatis.com)
