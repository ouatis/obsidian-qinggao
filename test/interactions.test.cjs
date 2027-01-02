const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');

const PROJECT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(PROJECT, 'manifest.json'), 'utf8'));
const BUNDLE = process.env.QG_BUNDLE ?? path.resolve(PROJECT, 'main.js');
const src = fs.readFileSync(BUNDLE, 'utf8');

const externals = {
  obsidian: path.join(__dirname, 'stubs', 'obsidian.cjs'),
  '@codemirror/state': require.resolve('@codemirror/state', { paths: [PROJECT] }),
  '@codemirror/view': require.resolve('@codemirror/view', { paths: [PROJECT] }),
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (externals[request]) return externals[request];
  return origResolve.call(this, request, ...rest);
};

const cjsModule = new Module(BUNDLE, module);
cjsModule.filename = BUNDLE;
cjsModule.paths = Module._nodeModulePaths(PROJECT);
cjsModule._compile(src, BUNDLE);
const PluginClass = cjsModule.exports.default ?? cjsModule.exports;
const obsidianStub = require('./stubs/obsidian.cjs');
const { EditorState, StateEffect } = require(externals['@codemirror/state']);
const { EditorView, keymap } = require(externals['@codemirror/view']);

function makePlugin() {
  const plugin = new PluginClass(
    {
      workspace: { on: () => ({}) },
      vault: { getConfig: (k) => (k === 'useTab' ? false : 2) },
    },
    manifest,
  );
  plugin.settings = {
    typingHelper: true,
    digitLetterSpace: true,
    spaceExceptions: 'n8n, python3',
    formatFrontmatter: false,
    capitalizeHeadings: false,
    maxTableWidth: 40,
    ignoredPaths: [],
  };
  return plugin;
}

function makeEditor(initial, cursor = { line: 0, ch: 0 }, opts = {}) {
  let text = initial;
  let pos = { ...cursor };
  let replaceCalls = 0;
  let selected = Boolean(opts.selected);
  const toOffset = (p) => {
    const lines = text.split('\n');
    let offset = 0;
    for (let i = 0; i < p.line; i += 1) offset += lines[i].length + 1;
    return offset + p.ch;
  };
  const fromOffset = (offset) => {
    const before = text.slice(0, offset).split('\n');
    return { line: before.length - 1, ch: before[before.length - 1].length };
  };
  return {
    getValue: () => text,
    setValue: (v) => { text = v; },
    lineCount: () => text.split('\n').length,
    getLine: (n) => text.split('\n')[n],
    setLine: (n, v) => {
      const lines = text.split('\n');
      lines[n] = v;
      text = lines.join('\n');
    },
    getCursor: () => ({ ...pos }),
    setCursor: (p) => { pos = { ...p }; },
    somethingSelected: () => selected,
    setSelected: (v) => { selected = Boolean(v); },
    offsetToPos: fromOffset,
    getReplaceCalls: () => replaceCalls,
    replaceRange: (replacement, from, to = from) => {
      replaceCalls += 1;
      const a = toOffset(from);
      const b = toOffset(to);
      text = text.slice(0, a) + replacement + text.slice(b);
    },
    replaceSelection: (replacement) => {
      replaceCalls += 1;
      const a = toOffset(pos);
      text = text.slice(0, a) + replacement + text.slice(a);
    },
  };
}

test('smartPasteText prefixes multi-line paste inside list and blockquote', () => {
  const plugin = makePlugin();
  const listEditor = makeEditor('- ', { line: 0, ch: 2 });
  assert.equal(plugin.smartPasteText(listEditor, 'line 1\nline 2'), 'line 1\n- line 2');

  const quoteEditor = makeEditor('> ', { line: 0, ch: 2 });
  assert.equal(plugin.smartPasteText(quoteEditor, 'a\nb'), 'a\n> b');
});

test('handleBackspace joins empty list item with previous item and renumbers ordered list', () => {
  const plugin = makePlugin();
  const editor = makeEditor('1. first\n2. \n3. third', { line: 1, ch: 3 });
  assert.equal(plugin.handleBackspace(editor), true);
  assert.equal(editor.getValue(), '1. first\n2. third');
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 8 });
});

test('handleBackspace preserves leading indentation when outdenting a nested blockquote', () => {
  const plugin = makePlugin();
  const editor = makeEditor('  >> ', { line: 0, ch: 5 });
  assert.equal(plugin.handleBackspace(editor), true);
  assert.equal(editor.getValue(), '  > ');
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 4 });
});

test('formatSelection preserves inline selections without appending a trailing newline', () => {
  const plugin = makePlugin();
  let replaced = null;
  plugin.formatSelection({
    getSelection: () => '学习Obsidian插件',
    replaceSelection: (value) => { replaced = value; },
  });
  assert.equal(replaced, '学习 Obsidian 插件');

  plugin.formatSelection({
    getSelection: () => '学习Obsidian插件\n',
    replaceSelection: (value) => { replaced = value; },
  });
  assert.equal(replaced, '学习 Obsidian 插件\n');
});

test('toggleIgnore refuses vault root folder and formatFolder displays / for root', async () => {
  const rootFile = { path: 'NOW.md', parent: { path: '', isRoot: () => true } };
  let confirmMessage = null;
  let saved = false;
  const plugin = new PluginClass(
    {
      workspace: { on: () => ({}), getActiveFile: () => rootFile },
      vault: { getMarkdownFiles: () => [rootFile] },
    },
    manifest,
  );
  plugin.settings = { ...makePlugin().settings, ignoredPaths: [] };
  plugin.saveSettings = async () => { saved = true; };
  plugin.showConfirm = (_title, message) => { confirmMessage = message; };

  await plugin.toggleIgnore('folder');
  assert.deepEqual(plugin.settings.ignoredPaths, []);
  assert.equal(saved, false);

  plugin.formatFolder();
  assert.ok(confirmMessage && confirmMessage.includes('/'));
  assert.ok(!confirmMessage.includes('""') && !confirmMessage.includes('「」'));
});

test('handleListTab indents and outdents list items cleanly', () => {
  const plugin = makePlugin();
  const editor = makeEditor('- item', { line: 0, ch: 6 });
  assert.equal(plugin.handleListTab(editor, false), true);
  assert.equal(editor.getValue(), '  - item');
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 8 });

  assert.equal(plugin.handleListTab(editor, true), true);
  assert.equal(editor.getValue(), '- item');
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 6 });
});

test('handleListEnter continues numbered lists and exits empty items', () => {
  const plugin = makePlugin();
  const editor = makeEditor('1. hello', { line: 0, ch: 8 });
  assert.equal(plugin.handleListEnter(editor), true);
  assert.equal(editor.getValue(), '1. hello\n2. ');
  assert.deepEqual(editor.getCursor(), { line: 1, ch: 3 });

  assert.equal(plugin.handleListEnter(editor), true);
  assert.equal(editor.getValue(), '1. hello\n');
});

test('handleTableTab and handleTableEnter move across cells and append rows at table end', () => {
  const plugin = makePlugin();
  const editor = makeEditor('| a | b |\n| --- | --- |\n| 1 | 2 |', { line: 0, ch: 2 });
  assert.equal(plugin.handleTableTab(editor, false), true);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 6 });

  editor.setCursor({ line: 2, ch: 9 });
  assert.equal(plugin.handleTableEnter(editor), true);
  assert.equal(editor.lineCount(), 4);
  assert.equal(editor.getLine(3), '|  |  |');
});

test('moveListItem swaps sibling blocks including nested children', () => {
  const plugin = makePlugin();
  const editor = makeEditor('- a\n  - a1\n- b', { line: 0, ch: 2 });
  assert.equal(plugin.moveListItem(editor, 1), true);
  assert.equal(editor.getValue(), '- b\n- a\n  - a1');
  assert.deepEqual(editor.getCursor(), { line: 1, ch: 2 });
});

test('footnoteNavigate jumps between reference and definition and lintFootnotes flags issues outside code fences', () => {
  const plugin = makePlugin();
  const editor = makeEditor('正文[^1]。\n\n```md\n[^99]\n[^98]:code\n```\n\n[^1]: 说明\n[^2]: 孤立\n', { line: 0, ch: 4 });
  plugin.footnoteNavigate(editor);
  assert.deepEqual(editor.getCursor(), { line: 7, ch: 8 });

  plugin.footnoteNavigate(editor);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 6 });

  const issues = plugin.lintFootnotes(editor);
  assert.equal(issues.length, 1);
  assert.ok(issues[0].includes('[^2]'));
  assert.ok(!issues.join('\n').includes('[^99]') && !issues.join('\n').includes('[^98]'));
});

test('P0-4: formatYaml preserves Date values, block scalar blank lines, skips null tags, and ignores fenced H1', () => {
  const plugin = makePlugin();
  plugin.settings.formatFrontmatter = true;
  const dateObj = new Date('2026-12-31T00:00:00Z');
  let stringified = null;
  const origParse = obsidianStub.parseYaml;
  const origStringify = obsidianStub.stringifyYaml;
  try {
    obsidianStub.parseYaml = () => ({
      z: 1,
      created: dateObj,
      tags: ['#alpha', null, undefined, 'beta', 'alpha'],
      note: 'line1\n\nline2',
    });
    obsidianStub.stringifyYaml = (obj) => {
      stringified = obj;
      return 'created: 2026-12-31\nnote: |\n  line1\n\n  line2\ntags:\n  - alpha\n  - beta\ntitle: Real Heading\nz: 1\n';
    };
    const doc = '---\nz: 1\n---\n\n```bash\n# bash comment\n```\n\n# Real Heading\n';
    const out = plugin.formatText(doc, { basename: 'Fallback' });
    assert.ok(stringified.created instanceof Date);
    assert.equal(stringified.created.getTime(), dateObj.getTime());
    assert.deepEqual(stringified.tags, ['alpha', 'beta']);
    assert.equal(stringified.title, 'Real Heading');
    assert.ok(out.includes('  line1\n\n  line2'));
  } finally {
    obsidianStub.parseYaml = origParse;
    obsidianStub.stringifyYaml = origStringify;
  }
});

test('P0-5: CM6 filterTyping never interrupts IME composition, preserves scrollIntoView/effects, isolates per-view wrap, and skips YAML/math', () => {
  const plugin = makePlugin();
  const exts = plugin.buildEditorExtensions();

  // 1. Active IME composition after digits (e.g. "2026" + pinyin "n") stays untouched.
  let s1 = EditorState.create({ doc: '2026', selection: { anchor: 4 }, extensions: exts });
  s1 = s1.update({ changes: { from: 4, insert: 'n' }, userEvent: 'input.type.compose.start' }).state;
  assert.equal(s1.doc.toString(), '2026n');

  // 2. Direct non-compose input still spaces digits/letters and converts CJK punctuation while keeping scrollIntoView & effects.
  const ping = StateEffect.define();
  let s2 = EditorState.create({ doc: 'test', selection: { anchor: 4 }, extensions: exts });
  const trDigit = s2.update({ changes: { from: 4, insert: '1' }, userEvent: 'input.type', scrollIntoView: true, effects: ping.of('ok') });
  assert.equal(trDigit.state.doc.toString(), 'test 1');
  assert.equal(trDigit.scrollIntoView, true);
  assert.ok(trDigit.effects.some((e) => e.is(ping) && e.value === 'ok'));

  let sCjk = EditorState.create({ doc: '中文', selection: { anchor: 2 }, extensions: exts });
  sCjk = sCjk.update({ changes: { from: 2, insert: ',' }, userEvent: 'input.type' }).state;
  assert.equal(sCjk.doc.toString(), '中文，');

  // 3. Typing inside YAML frontmatter and display/inline math is skipped.
  let sYaml = EditorState.create({ doc: '---\n中文\n---', selection: { anchor: 6 }, extensions: exts });
  sYaml = sYaml.update({ changes: { from: 6, insert: ':' }, userEvent: 'input.type' }).state;
  assert.equal(sYaml.doc.toString(), '---\n中文:\n---');

  let sMath = EditorState.create({ doc: '$$\n中文\n$$', selection: { anchor: 5 }, extensions: exts });
  sMath = sMath.update({ changes: { from: 5, insert: ',' }, userEvent: 'input.type' }).state;
  assert.equal(sMath.doc.toString(), '$$\n中文,\n$$');

  // 4. Per-view IME wrap via real domEventHandlers: wraps on pair commit, clears on non-pair commit, never leaks across views.
  const makeMockView = (state) => {
    const view = {
      state,
      dom: { isConnected: true },
      dispatch(spec) {
        view.state = view.state.update(spec).state;
      },
    };
    return view;
  };
  const viewA = makeMockView(EditorState.create({ doc: 'hello', selection: { anchor: 0, head: 5 }, extensions: exts }));
  const viewB = makeMockView(EditorState.create({ doc: 'world', selection: { anchor: 0, head: 0 }, extensions: exts }));
  const handlers = exts.find((e) => e && e.domEventHandlers).domEventHandlers;

  // Start IME composition with selection on viewA, then commit 「 -> wraps to 「hello」 and clears wrap.
  handlers.compositionstart({}, viewA);
  // viewB must NOT see viewA's IME wrap!
  viewB.dispatch({ changes: { from: 0, to: 0, insert: '「' }, userEvent: 'input.type' });
  assert.equal(viewB.state.doc.toString(), '「」world');

  viewA.dispatch({ changes: { from: 0, to: 5, insert: '「' }, userEvent: 'input.type.compose' });
  assert.equal(viewA.state.doc.toString(), '「hello」');

  // Start IME composition on selection, replace with non-pair text "你好", then type "(" -> must NOT resurrect old selection.
  const viewC = makeMockView(EditorState.create({ doc: 'hello', selection: { anchor: 0, head: 5 }, extensions: exts }));
  handlers.compositionstart({}, viewC);
  viewC.dispatch({ changes: { from: 0, to: 5, insert: '你好' }, userEvent: 'input.type.compose' });
  handlers.compositionend({}, viewC);
  assert.equal(viewC.state.doc.toString(), '你好');
  viewC.dispatch({ changes: { from: 0, to: 0, insert: '(' }, userEvent: 'input.type' });
  assert.equal(viewC.state.doc.toString(), '()你好');
});

test('P0-6: onPaste passes through HTML/files, preserves JS spread and fenced code, and smartPasteText handles spaced quotes, tasks, and numbered lists', () => {
  const plugin = makePlugin();

  // Rich HTML paste is left to Obsidian.
  const htmlEditor = makeEditor('', { line: 0, ch: 0 });
  let htmlPrevented = false;
  plugin.onPaste({
    defaultPrevented: false,
    preventDefault: () => { htmlPrevented = true; },
    clipboardData: {
      files: [],
      getData: (type) => (type === 'text/html' ? '<p><b>hi</b>...</p>' : 'hi...'),
    },
  }, htmlEditor);
  assert.equal(htmlPrevented, false);

  // File attachment paste is left to Obsidian.
  let filePrevented = false;
  plugin.onPaste({
    defaultPrevented: false,
    preventDefault: () => { filePrevented = true; },
    clipboardData: {
      files: [{ name: 'img.png' }],
      getData: (type) => (type === 'text/plain' ? 'hi...' : ''),
    },
  }, htmlEditor);
  assert.equal(filePrevented, false);

  // Plain JS spread syntax is NOT corrupted into ellipsis.
  const codePasteEditor = makeEditor('', { line: 0, ch: 0 });
  let spreadPrevented = false;
  plugin.onPaste({
    defaultPrevented: false,
    preventDefault: () => { spreadPrevented = true; },
    clipboardData: {
      files: [],
      getData: (type) => (type === 'text/plain' ? 'const x = { ...obj };' : ''),
    },
  }, codePasteEditor);
  assert.equal(spreadPrevented, false);

  // Plain prose ellipsis/punctuation is still cleaned.
  const prosePasteEditor = makeEditor('', { line: 0, ch: 0 });
  let prosePrevented = false;
  plugin.onPaste({
    defaultPrevented: false,
    preventDefault: () => { prosePrevented = true; },
    clipboardData: {
      files: [],
      getData: (type) => (type === 'text/plain' ? '等等... 好吧。。。' : ''),
    },
  }, prosePasteEditor);
  assert.equal(prosePrevented, true);
  assert.equal(prosePasteEditor.getValue(), '等等… 好吧。');

  // smartPasteText: spaced nested quote, task unchecked continuation, incrementing ordered list.
  assert.equal(plugin.smartPasteText(makeEditor('> > ', { line: 0, ch: 4 }), 'a\nb'), 'a\n> > b');
  assert.equal(plugin.smartPasteText(makeEditor('- [x] ', { line: 0, ch: 6 }), 'a\nb'), 'a\n- [ ] b');
  assert.equal(plugin.smartPasteText(makeEditor('1. ', { line: 0, ch: 3 }), 'a\nb\nc'), 'a\n2. b\n3. c');
});

test('P1-1: buildEditorExtensions does not intercept Mod-a and respects typingHelper: false', () => {
  const plugin = makePlugin();
  assert.equal(plugin.selectInlineCode, undefined);
  const state = EditorState.create({ doc: '`code`', extensions: plugin.buildEditorExtensions() });
  const bindings = state.facet(keymap).flat();
  assert.equal(bindings.some((b) => String(b.key).toLowerCase() === 'mod-a'), false);

  // When typingHelper is off, Tab/Enter/Shift-Tab handlers return false.
  plugin.settings.typingHelper = false;
  const tabBinding = bindings.find((b) => b.key === 'Tab');
  assert.equal(tabBinding.run({ composing: false, state }), false);
});

test('P1-2: table Shift-Tab moves left, Tab skips separator and trailing pipe, Enter exits empty last row, and fences/selections are guarded', () => {
  const plugin = makePlugin();
  const editor = makeEditor('| a | b |\n| --- | --- |\n| 1 | 2 |', { line: 0, ch: 6 });

  // Shift-Tab moves from cell 1 back to cell 0 (previously stuck at ch: 6).
  assert.equal(plugin.handleTableTab(editor, true), true);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 2 });

  // Tab from last cell of header jumps across separator row to first body cell (not outside trailing pipe).
  editor.setCursor({ line: 0, ch: 6 });
  assert.equal(plugin.handleTableTab(editor, false), true);
  assert.deepEqual(editor.getCursor(), { line: 2, ch: 2 });

  // Shift-Tab from first body cell jumps back across separator row to last header cell.
  assert.equal(plugin.handleTableTab(editor, true), true);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 6 });

  // Enter on empty last row exits table cleanly instead of appending infinite rows.
  const emptyRowEditor = makeEditor('| a | b |\n| --- | --- |\n|  |  |', { line: 2, ch: 2 });
  assert.equal(plugin.handleTableEnter(emptyRowEditor), true);
  assert.equal(emptyRowEditor.lineCount(), 3);
  assert.equal(emptyRowEditor.getLine(2), '');
  assert.deepEqual(emptyRowEditor.getCursor(), { line: 2, ch: 0 });

  // handleListEnter at ch 0 before "- hello" returns false so native split works.
  const listEditor = makeEditor('- hello', { line: 0, ch: 0 });
  assert.equal(plugin.handleListEnter(listEditor), false);

  // Inside fenced code block or with active selection, shortcuts return false.
  const fenceEditor = makeEditor('```md\n| a | b |\n- item\n```', { line: 1, ch: 2 });
  assert.equal(plugin.handleTableTab(fenceEditor, false), false);
  fenceEditor.setCursor({ line: 2, ch: 6 });
  assert.equal(plugin.handleListEnter(fenceEditor), false);
  const selEditor = makeEditor('- item', { line: 0, ch: 6 }, { selected: true });
  assert.equal(plugin.handleListTab(selEditor, false), false);
});

test('P1-3: moveListItem never swallows headings or teleports across headings, paragraphs, blank lines, or code fences', () => {
  const plugin = makePlugin();
  const acrossHeading = makeEditor('- a\n## Heading\n- b', { line: 0, ch: 2 });
  assert.equal(plugin.moveListItem(acrossHeading, 1), false);
  assert.equal(acrossHeading.getValue(), '- a\n## Heading\n- b');

  const acrossBlank = makeEditor('- a\n\n- b', { line: 0, ch: 2 });
  assert.equal(plugin.moveListItem(acrossBlank, 1), false);

  const insideFence = makeEditor('```md\n- a\n- b\n```', { line: 1, ch: 2 });
  assert.equal(plugin.moveListItem(insideFence, 1), false);
});

test('P1-4: insertFootnote and handleBackspace apply edits atomically in a single replaceRange call', () => {
  const plugin = makePlugin();

  // insertFootnote: single edit, no triple newline, ignores `[^99]` inside code.
  const fnEditor = makeEditor('正文，代码 `[^99]`。\n\n', { line: 0, ch: 2 });
  plugin.insertFootnote(fnEditor);
  assert.equal(fnEditor.getReplaceCalls(), 1);
  assert.equal(fnEditor.getValue(), '正文[^1]，代码 `[^99]`。\n\n[^1]: ');
  assert.deepEqual(fnEditor.getCursor(), { line: 2, ch: 6 });

  // handleBackspace: deletes empty ordered item and renumbers following items in ONE replaceRange call.
  const bsEditor = makeEditor('1. first\n2. \n3. third\n4. fourth', { line: 1, ch: 3 });
  assert.equal(plugin.handleBackspace(bsEditor), true);
  assert.equal(bsEditor.getReplaceCalls(), 1);
  assert.equal(bsEditor.getValue(), '1. first\n2. third\n3. fourth');
  assert.deepEqual(bsEditor.getCursor(), { line: 0, ch: 8 });
});

test('P1-7 & P1-8: formatSelection, formatTables, lintFootnotes, isIgnored/toggleIgnore, batchFormat, and onunload icon cleanup', async () => {
  const plugin = makePlugin();

  // formatSelection preserves leading/trailing whitespace and does not treat --- HR as frontmatter.
  let out = null;
  plugin.formatSelection({ getSelection: () => ' 中文English ', replaceSelection: (v) => { out = v; } });
  assert.equal(out, ' 中文 English ');
  plugin.formatSelection({ getSelection: () => '---\n中文English\n---\n', replaceSelection: (v) => { out = v; } });
  assert.equal(out, '---\n中文 English\n---\n');

  // formatTables leaves YAML frontmatter untouched.
  const tblEditor = makeEditor('---\ndesc: |\n  | a | b |\n  | --- | --- |\n---\n\n| 名称 | 值 |\n| --- | ---: |\n| 中文 | 42 |');
  plugin.formatTables(tblEditor);
  assert.ok(tblEditor.getValue().startsWith('---\ndesc: |\n  | a | b |\n  | --- | --- |\n---\n\n| 名称 |   值 |'));

  // lintFootnotes ignores inline code / math footnotes and recognizes nested references inside definitions.
  const lintEditor = makeEditor('正文[^1]，`[^code]` 与 $[^math]$。\n\n[^1]: 见[^2]\n[^2]: 详细说明\n');
  assert.deepEqual(plugin.lintFootnotes(lintEditor), []);

  // isIgnored normalizes backslashes, ./, leading and trailing slashes; toggleIgnore deduplicates normalized paths.
  plugin.settings.ignoredPaths = ['./archive\\', '/drafts/note.md'];
  assert.equal(plugin.isIgnored('archive/sub/a.md'), true);
  assert.equal(plugin.isIgnored('drafts/note.md'), true);
  assert.equal(plugin.isIgnored('archive2/a.md'), false);

  const archiveFile = { path: 'archive/note.md', parent: { path: 'archive', isRoot: () => false } };
  const togglePlugin = new PluginClass({ workspace: { on: () => ({}), getActiveFile: () => archiveFile } }, manifest);
  togglePlugin.settings = { ...plugin.settings, ignoredPaths: ['./archive'] };
  togglePlugin.saveSettings = async () => {};
  await togglePlugin.toggleIgnore('folder');
  assert.deepEqual(togglePlugin.settings.ignoredPaths, []);

  // batchFormat processes non-ignored files after confirm callback.
  const files = [{ path: 'a.md', basename: 'a' }, { path: 'archive/b.md', basename: 'b' }];
  const contents = { 'a.md': '中文English\n', 'archive/b.md': '中文English\n' };
  const batchPlugin = new PluginClass({
    workspace: { on: () => ({}) },
    vault: {
      getMarkdownFiles: () => files,
      process: async (file, fn) => { contents[file.path] = fn(contents[file.path]); },
    },
  }, manifest);
  batchPlugin.settings = { ...plugin.settings };
  let confirmRun = null;
  batchPlugin.showConfirm = (_title, _msg, onConfirm) => { confirmRun = onConfirm; };
  batchPlugin.formatVault();
  assert.ok(confirmRun);
  await confirmRun();
  assert.equal(contents['a.md'], '中文 English\n');
  assert.equal(contents['archive/b.md'], '中文English\n');

  // Locale fallback to moment.locale() when getLanguage is unavailable (Obsidian 1.5.0-1.8.6).
  const origGetLanguage = obsidianStub.getLanguage;
  const origMoment = obsidianStub.moment;
  const zhCommands = [];
  try {
    obsidianStub.getLanguage = undefined;
    obsidianStub.moment = { locale: () => 'zh-cn' };
    const zhPlugin = new PluginClass({ workspace: { on: () => ({}) } }, manifest);
    zhPlugin.addCommand = (cmd) => zhCommands.push(cmd.name);
    await zhPlugin.onload();
    assert.ok(zhCommands.includes('格式化当前笔记'));
  } finally {
    obsidianStub.getLanguage = origGetLanguage;
    obsidianStub.moment = origMoment;
  }

  // onunload removes the registered Phosphor ribbon icon.
  const removed = [];
  const origRemoveIcon = obsidianStub.removeIcon;
  try {
    obsidianStub.removeIcon = (id) => removed.push(id);
    plugin.onunload();
    assert.deepEqual(removed, ['faircopy-format']);
  } finally {
    obsidianStub.removeIcon = origRemoveIcon;
  }
});
