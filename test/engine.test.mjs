import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitFrontmatter,
  joinFrontmatter,
  normalizeInlineLine,
  formatBody,
  formatDocument,
  formatTables,
  formatFootnotes,
  mergeDuplicateFootnoteDefinitions,
  fixLazyFootnoteDefinitions,
  removeOrphanedFootnoteDefinitions,
  footnoteAfterPunctuation,
  visualWidth,
  parseTableRow,
  pipePositions,
  firstH1,
  cleanPastedPunctuation,
} from '../src/engine.js';
import { computeTypingEdit, needDigitLetterSpace, insideCode } from '../src/typing.js';

test('CJK spacing and punctuation cleanup preserve inline code and links', () => {
  const input = '中文English混排 ， 语 义 `code_here` 和 [[中文 笔记]] ... 。。。';
  const out = normalizeInlineLine(input, { cjkInnerSpace: true });
  assert.equal(out, '中文 English 混排，语义 `code_here` 和 [[中文 笔记]] …。');
});

test('a space between two CJK characters stays unless cjkInnerSpace is on', () => {
  for (const line of ['不 我已经没有力量了', '刘方 译', '莫斯科\u3000一八八〇年五月二十九日', '한국어 문장입니다']) {
    assert.equal(normalizeInlineLine(line), line);
  }
  assert.equal(normalizeInlineLine('不 我已经没有力量了', { cjkInnerSpace: true }), '不我已经没有力量了');
});

test('punctuation spacing never reaches the markers that open a line', () => {
  const keep = [
    '## 「标题」',
    '###### （六级）',
    '- 「引文」',
    '* 《书名》',
    '1. 「第一」',
    '2) 『第二』',
    '- [ ] 「待办」',
    '- [x] 「已办」',
    '> 「引文」',
    '> > ## 「嵌套」',
    '  - 「缩进」',
  ];
  for (const line of keep) assert.equal(normalizeInlineLine(line), line);
  // The rule still applies after the marker, and runs of spaces in it still collapse.
  assert.equal(normalizeInlineLine('## 标题 「引文」'), '## 标题「引文」');
  assert.equal(normalizeInlineLine('##   「标题」'), '## 「标题」');
  // Hashes without a space are not a heading, so there is nothing to protect.
  assert.equal(normalizeInlineLine('#标签 「引文」'), '#标签「引文」');
  assert.equal(formatBody('## 「标题」\n\n正文\n'), '## 「标题」\n\n正文\n');
});

test('formatBody handles headings, lists, fences, and trailing spaces without forcing Title Case by default', () => {
  const input = '  ##   hello world   \n* item 1\n\n* item 2\n*\n```\nkeep_underscore\n```\n';
  assert.equal(formatBody(input), '## hello world\n\n- item 1\n- item 2\n\n```\nkeep_underscore\n```\n');
  assert.equal(
    formatBody(input, { capitalizeHeadings: true }),
    '## Hello World\n\n- item 1\n- item 2\n\n```\nkeep_underscore\n```\n',
  );
});

test('a star that opens italics is not taken for a bullet missing its space', () => {
  // A stanza set in italics: the closing star ends the stanza's last line.
  const stanza = '*我离金色黎明更近了 [^1]\n沉进克劳利那身意象的制服 [^2]\n扮演希姆莱神圣的梦境王国 [^3]*\n';
  assert.equal(formatBody(stanza), stanza);
  assert.equal(formatBody('*David Bowie, 1971*\n'), '*David Bowie, 1971*\n');
  assert.equal(formatBody('*注意：*后面\n'), '*注意：*后面\n');
  // No star can close it before the paragraph ends: still a bullet missing its space.
  assert.equal(formatBody('*第一项\n*第二项\n'), '- 第一项\n- 第二项\n');
  assert.equal(formatBody('*第一行\n\n第二段*\n'), '- 第一行\n\n第二段*\n');
  assert.equal(formatBody('*see `a*b` here\n'), '- see `a*b` here\n');
});

test('formatDocument leaves frontmatter untouched when yamlFormatter is omitted', () => {
  const doc = '---\nz_key: 1\na_key: 2\n---\n\n中文English\n';
  assert.equal(formatDocument(doc, {}), '---\nz_key: 1\na_key: 2\n---\n\n中文 English\n');
});

test('formatTables aligns CJK double-width columns', () => {
  const input = '| 名称 | 值 |\n| --- | ---: |\n| 中文 | 42 |';
  const out = formatTables(input);
  assert.equal(out, '| 名称 |   值 |\n| ---- | ---: |\n| 中文 |   42 |');
});

test('formatFootnotes renumbers and moves definitions to bottom', () => {
  const input = '正文[^b]和[^a]。\n[^a]: 第一条\n[^b]: 第二条\n';
  const out = formatFootnotes(input);
  assert.equal(out, '正文[^1]和[^2]。\n\n[^1]: 第二条\n[^2]: 第一条\n');
});

test('footnote maintenance helpers handle duplicates, lazy colons, orphans, and punctuation', () => {
  assert.equal(fixLazyFootnoteDefinitions('[^1]:no space\n'), '[^1]: no space\n');
  assert.equal(removeOrphanedFootnoteDefinitions('正文[^1]。\n\n[^1]: a\n[^2]: b\n'), '正文[^1]。\n\n[^1]: a\n');
  assert.equal(mergeDuplicateFootnoteDefinitions('正文[^1]。\n\n[^1]: a\n[^1]: b\n'), '正文[^1]。\n\n[^1]: a / b\n');
  assert.equal(footnoteAfterPunctuation('句子[^1]。'), '句子。[^1]');
});

test('splitFrontmatter and joinFrontmatter round-trip cleanly', () => {
  const doc = '---\ntitle: 测试\n---\n\n正文\n';
  const parsed = splitFrontmatter(doc);
  assert.equal(parsed.hasYaml, true);
  assert.equal(parsed.yaml, 'title: 测试');
  assert.equal(joinFrontmatter(parsed.yaml, parsed.body, parsed.leadingBlankAfterYaml), doc);
});

test('typing helpers handle CJK punctuation, autopair, and digit-letter exceptions', () => {
  assert.deepEqual(computeTypingEdit('中文', '', ','), { deleteBefore: 0, deleteAfter: 0, insert: '，', cursor: 1 });
  assert.deepEqual(computeTypingEdit('中文', '', '('), { deleteBefore: 0, deleteAfter: 0, insert: '（）', cursor: 1 });
  assert.equal(needDigitLetterSpace('第3', '章', ''), false);
  assert.equal(needDigitLetterSpace('python', '3', 'n8n, python3'), false);
  assert.equal(needDigitLetterSpace('test', '1', 'n8n, python3'), true);
});

test('normalizeInlineLine protects bare URLs and inline/display math from underscore rewrites', () => {
  assert.equal(
    normalizeInlineLine('参考 https://example.com/a_b_c 和 $a_1 + b_2$ 以及 $$x_1 + y_2$$ 与 _斜体_。'),
    '参考 https://example.com/a_b_c 和 $a_1 + b_2$ 以及 $$x_1 + y_2$$ 与 *斜体*。',
  );
  assert.equal(
    normalizeInlineLine('价格 $5 and $10 与 __粗体__'),
    '价格 $5 and $10 与 **粗体**',
  );
});

test('visualWidth and formatTables count CJK fullwidth punctuation as double width', () => {
  assert.equal(visualWidth('「中文」，'), 10);
  const input = '| 名称 | 备注 |\n| --- | --- |\n| 「中文」， | ok |';
  assert.equal(
    formatTables(input),
    '| 名称       | 备注 |\n| ---------- | ---- |\n| 「中文」， | ok   |',
  );
});

test('formatFootnotes preserves multi-line definitions and keeps unnumbered orphans after numbered ones', () => {
  const input = '正文[^a]。\n\n[^orphan]: 孤立条目\n[^a]: 第一行\n    第二行\n\n    第三段\n';
  assert.equal(
    formatFootnotes(input),
    '正文[^1]。\n\n[^1]: 第一行\n    第二行\n\n    第三段\n[^orphan]: 孤立条目\n',
  );
});

test('insideCode matches opening fence character and length', () => {
  assert.equal(insideCode(['```md', '~~~', 'still inside'], ''), true);
  assert.equal(insideCode(['````md', '```', 'still inside'], ''), true);
  assert.equal(insideCode(['```md', '~~~', '```'], ''), false);
});

test('nested code fences stay untouched across formatting, tables, and lazy footnotes', () => {
  const input = [
    '````markdown',
    '```',
    '## 未改写Title',
    '中文English无空格',
    '* item',
    '| a | b |',
    '| --- | --- |',
    '| 中文 | 1 |',
    '[^1]:lazy',
    '```',
    '````',
    '',
    '正文English',
    '',
  ].join('\n');
  const expected = input.replace('正文English', '正文 English');
  assert.equal(formatDocument(input, { capitalizeHeadings: true }), expected);
  assert.equal(fixLazyFootnoteDefinitions(input), input);
});

test('splitFrontmatter and formatDocument preserve frontmatter-only notes without trailing newline', () => {
  const doc = '---\ntitle: 测试\n---';
  const parsed = splitFrontmatter(doc);
  assert.equal(parsed.hasYaml, true);
  assert.equal(parsed.yaml, 'title: 测试');
  assert.equal(parsed.body, '');
  assert.equal(formatDocument(doc, {}), '---\ntitle: 测试\n---\n');
});

test('P0-1: protects diff context spaces, double blank lines, callout fences, indented code, and code regexes', () => {
  const diffDoc = '```diff\n-old\n \n+new\n```\n';
  assert.equal(formatDocument(diffDoc, {}), diffDoc);

  const pythonDoc = '```python\ndef a():\n    pass\n\n\ndef b():\n    pass\n```\n';
  assert.equal(formatDocument(pythonDoc, {}), pythonDoc);

  const fenceListDoc = '```yaml\n- item1\n\n- item2\n```\n';
  assert.equal(formatDocument(fenceListDoc, {}), fenceListDoc);

  const mixedLists = '- unordered\n\n1. ordered\n';
  assert.equal(formatBody(mixedLists), mixedLists);

  const calloutFence = '> [!example]\n> ```js\n> const a_b = 1; // 中文English\n> ```\n\n正文English\n';
  assert.equal(
    formatDocument(calloutFence, {}),
    '> [!example]\n> ```js\n> const a_b = 1; // 中文English\n> ```\n\n正文 English\n',
  );

  const indentedCode = '正文English\n\n    # comment\n    *ptr = 1;\n    +offset;\n    中文English\n\n\n    next_line = 2\n\n结束。\n';
  assert.equal(
    formatDocument(indentedCode, {}),
    '正文 English\n\n    # comment\n    *ptr = 1;\n    +offset;\n    中文English\n\n\n    next_line = 2\n\n结束。\n',
  );

  const footnoteCodeDoc = '正文[^a]。\n\n行内代码 `[^y]`。\n\n```js\nconst re = /[^x]/;\n```\n\n[^a]: 说明\n';
  assert.equal(
    formatFootnotes(footnoteCodeDoc),
    '正文[^1]。\n\n行内代码 `[^y]`。\n\n```js\nconst re = /[^x]/;\n```\n\n[^1]: 说明\n',
  );
});

test('P0-2: protects multi-line display math blocks and backslash-bounded inline LaTeX', () => {
  const mathBlock = '正文English\n\n$$\n+a - b\n(x)_{1} + (y)_{2}\na + ... + z\n$$\n\n后续English\n';
  assert.equal(
    formatDocument(mathBlock, {}),
    '正文 English\n\n$$\n+a - b\n(x)_{1} + (y)_{2}\na + ... + z\n$$\n\n后续 English\n',
  );

  assert.equal(
    normalizeInlineLine('公式 $\\frac{a}{b}_{1} + \\frac{c}{d}_{2}$ 与 $\\text{中文English}$ 和 $\\alpha\\\\$ 以及 $\\$5$'),
    '公式 $\\frac{a}{b}_{1} + \\frac{c}{d}_{2}$ 与 $\\text{中文English}$ 和 $\\alpha\\\\$ 以及 $\\$5$',
  );
  assert.equal(normalizeInlineLine('$$x_1 + y_2$$ ^eq1'), '$$x_1 + y_2$$ ^eq1');
});

test('P0-3: protects Obsidian block IDs, tags, Chinese footnotes, orphan numeric collisions, and multi-backtick spans', () => {
  assert.equal(normalizeInlineLine('这是一段文字。 ^my-block-id'), '这是一段文字。 ^my-block-id');
  assert.equal(normalizeInlineLine('正文English   ^block-1'), '正文 English ^block-1');
  assert.equal(normalizeInlineLine('#2026年 #笔记Obsidian #_private_ 测试'), '#2026年 #笔记Obsidian #_private_ 测试');
  assert.equal(normalizeInlineLine('正文[^注1]与[^注1]: 「引文」'), '正文[^注1]与[^注1]:「引文」');
  assert.equal(normalizeInlineLine('[^注1]: 「引文」与中文English'), '[^注1]: 「引文」与中文 English');

  // Orphan numeric [^1] must not collide with renumbered [^b].
  const orphanDoc = '正文[^b]。\n\n[^1]: 孤立条目\n[^b]: 新条目\n';
  const renumbered = formatFootnotes(orphanDoc);
  assert.equal(renumbered, '正文[^2]。\n\n[^1]: 孤立条目\n[^2]: 新条目\n');
  assert.equal(formatFootnotes(renumbered), renumbered);

  // Nested footnote references inside definitions get renumbered too.
  const nestedFn = '正文[^a]。\n\n[^a]: 见[^b]\n[^b]: 第二条\n';
  assert.equal(formatFootnotes(nestedFn), '正文[^1]。\n\n[^1]: 见[^2]\n[^2]: 第二条\n');

  // Mid-note footnote extraction is idempotent on the first pass.
  const midNote = '第一段[^a]。\n\n[^a]: 注释\n\n第二段。\n';
  const once = formatDocument(midNote, {});
  assert.equal(once, '第一段[^1]。\n\n第二段。\n\n[^1]: 注释\n');
  assert.equal(formatDocument(once, {}), once);

  // Multi-backtick inline code spans in prose and tables.
  assert.equal(normalizeInlineLine('测试 ``code ` 中文English`` 结束'), '测试 ``code ` 中文English`` 结束');
  assert.deepEqual(parseTableRow('| ``a | b`` | c |'), ['``a | b``', 'c']);
  assert.deepEqual(pipePositions('| ``a | b`` | c |'), [0, 12, 16]);
  assert.equal(insideCode([], '``code ` x`` after'), false);
  assert.equal(insideCode([], '``code ` still inside'), true);
});

test('P0-4: preserves empty frontmatter, UTF-8 BOM, trailing delimiter spaces, YAML ... end, and skips fenced H1', () => {
  assert.equal(formatDocument('---\n---\n\n正文English\n', {}), '---\n---\n\n正文 English\n');
  assert.equal(formatDocument('---\n---', {}), '---\n---\n');
  assert.equal(formatDocument('\uFEFF---\ntitle: 测试\n---\n\n正文English\n', {}), '\uFEFF---\ntitle: 测试\n---\n\n正文 English\n');
  assert.equal(formatDocument('---  \ntitle: 测试\n...  \n\n正文English\n', {}), '---\ntitle: 测试\n...\n\n正文 English\n');

  const h1Body = '```bash\n# bash comment\n```\n\n    # indented comment\n\n# Real Title\n';
  assert.equal(firstH1(h1Body), 'Real Title');
  assert.equal(firstH1('```bash\n# bash comment\n```\n'), undefined);
});

test('P0-7: preserves Western shared punctuation spacing, escaped underscores, paths, CJK intraword underscores, comments, and mixed prefixes', () => {
  assert.equal(
    normalizeInlineLine('He said “hello” — and ‘she’ smiled …'),
    'He said “hello” — and ‘she’ smiled …',
  );
  assert.equal(normalizeInlineLine('中文 “引号” — 说明'), '中文“引号”—说明');
  assert.equal(normalizeInlineLine('转义 \\_foo\\_ 和路径 src/_internal_/a.js 与 变量_foo_值'), '转义 \\_foo\\_ 和路径 src/_internal_/a.js 与 变量_foo_值');
  assert.equal(normalizeInlineLine('前 <!-- 中文English _keep_ --> 后 %% 中文English _keep_ %% 尾'), '前 <!-- 中文English _keep_ --> 后 %% 中文English _keep_ %% 尾');
  assert.equal(normalizeInlineLine('标签 <span class="a_b">中文</span> 与 [text][ref_id]'), '标签 <span class="a_b">中文</span> 与 [text][ref_id]');
  assert.equal(normalizeInlineLine('[ref_id]: https://example.com/a_b "中文English"'), '[ref_id]: https://example.com/a_b "中文English"');
  assert.equal(normalizeInlineLine('- > ## 「混合前缀」'), '- > ## 「混合前缀」');

  const multiComment = '<!--\n中文English _keep_\n-->\n\n%%\n中文English _keep_\n%%\n\n正文English\n';
  assert.equal(
    formatDocument(multiComment, {}),
    '<!--\n中文English _keep_\n-->\n\n%%\n中文English _keep_\n%%\n\n正文 English\n',
  );
});

test('P1-5 & P1-7: handles digit-letter exceptions, ReDoS guard, YAML/math insideCode, hard breaks, indented tables, flags, Title Case, and safe paste cleanup', () => {
  // Digit-letter exceptions with CJK or punctuation prefix, comma quantifiers, and ReDoS guard.
  assert.equal(needDigitLetterSpace('使用python', '3', 'n8n, python3'), false);
  assert.equal(needDigitLetterSpace('(python', '3', 'n8n, python3'), false);
  assert.equal(needDigitLetterSpace('ab', '1', '/[a-z]{2,4}\\d/, python3'), false);
  const t0 = Date.now();
  assert.equal(needDigitLetterSpace('aaaaaaaaaaaaaaaaaaaaaaaaa', '1', '/(a+)+$/'), true);
  assert.ok(Date.now() - t0 < 100);

  // insideCode protects YAML frontmatter, display math, and inline math (but not currency).
  assert.equal(insideCode(['---', 'title: 测试'], '中文'), true);
  assert.equal(insideCode(['---', 'title: 测试', '---'], '正文'), false);
  assert.equal(insideCode(['$$', 'a + b'], 'c'), true);
  assert.equal(insideCode([], '$a + ', '$'), true);
  assert.equal(insideCode([], '价格 $5 和 中文'), false);

  // CommonMark two-space hard line breaks survive body formatting.
  assert.equal(formatBody('第一行  \n第二行\n'), '第一行  \n第二行\n');
  assert.equal(formatBody('第一句。  \n第二句。\n'), '第一句。  \n第二句。\n');

  // Indented tables preserve leading indentation.
  assert.equal(
    formatTables('  | a | b |\n  | --- | --- |\n  | 中文 | 1 |'),
    '  | a    | b   |\n  | ---- | --- |\n  | 中文 | 1   |',
  );

  // repairMissingListSpace preserves flags, negative identifiers, decimals, and signed values.
  assert.equal(formatBody('-a\n-x\n-.5\n+Inf\n'), '-a\n-x\n-.5\n+Inf\n');
  assert.equal(formatBody('-第一项\n-hello world\n'), '- 第一项\n- hello world\n');

  // capitalizeHeadingLines handles "from", hyphenated acronyms, camelCase, math, and URLs.
  assert.equal(
    formatBody('## guide from CJK-Aware GraphQL for $x_1$ and https://example.com/a_b\n', { capitalizeHeadings: true }),
    '## Guide from CJK-Aware GraphQL for $x_1$ and https://example.com/a_b\n',
  );

  // cleanPastedPunctuation preserves code spread syntax and code blocks while cleaning prose.
  assert.equal(cleanPastedPunctuation('const y = { ...obj };'), 'const y = { ...obj };');
  assert.equal(cleanPastedPunctuation('```js\nconst y = { ...obj };\n// 等等...\n```'), '```js\nconst y = { ...obj };\n// 等等...\n```');
  assert.equal(cleanPastedPunctuation('行内 `{ ...obj }` 与等等... 以及。。。和，，'), '行内 `{ ...obj }` 与等等… 以及。和，');
});


