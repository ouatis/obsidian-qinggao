import {
  Plugin,
  Notice,
  MarkdownView,
  Modal,
  Setting,
  addIcon,
  removeIcon,
  parseYaml,
  stringifyYaml,
  editorInfoField,
} from 'obsidian';
import { keymap, EditorView } from '@codemirror/view';
import { EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import {
  splitFrontmatter,
  joinFrontmatter,
  formatBody,
  formatDocument,
  formatTables,
  formatFootnotes,
  fixLazyFootnoteDefinitions,
  mergeDuplicateFootnoteDefinitions,
  collectFootnoteRefs,
  firstH1,
  cleanPastedPunctuation,
  shiftHeadingLine,
  nextListMarker,
  nextFenceState,
  isThematicBreak,
  pipePositions,
  parseTableRow,
  computeProtectedLines,
} from './engine.js';
import { DEFAULT_SETTINGS, FaircopySettingTab } from './settings.js';
import { t } from './strings.js';
import { PAIRS, needDigitLetterSpace, insideCode, computeTypingEdit } from './typing.js';

function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortDeep(value[key]);
    return out;
  }
  return value;
}

function normalizePath(value) {
  return String(value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function isTableLine(line) {
  return /^\s*\|/.test(String(line ?? '')) && String(line ?? '').includes('|');
}

function isTableSeparatorRow(line) {
  if (!isTableLine(line)) return false;
  const cells = parseTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

function tableCellStarts(line) {
  const pipes = pipePositions(line);
  if (pipes.length < 2) return pipes;
  const last = pipes[pipes.length - 1];
  return line.slice(last + 1).trim() === '' ? pipes.slice(0, -1) : pipes;
}

function cellStart(line, pipeIndex) {
  const next = pipePositions(line).find((position) => position > pipeIndex);
  const end = next === undefined ? line.length : next;
  const segment = line.slice(pipeIndex + 1, end);
  const offset = segment.search(/\S/);
  if (offset !== -1) return pipeIndex + 1 + offset;
  return pipeIndex + (segment.length >= 2 ? 2 : 1);
}

function* docLinesBefore(doc, lineNumber) {
  for (let n = 1; n < lineNumber; n += 1) yield doc.line(n).text;
}

function* editorLinesBefore(editor, lineNo) {
  for (let i = 0; i < lineNo; i += 1) yield editor.getLine(i);
}

const imeEffect = StateEffect.define();
const imeField = StateField.define({
  create: () => ({ composing: false, wrap: null }),
  update(value, tr) {
    let next = value;
    for (const effect of tr.effects) {
      if (effect.is(imeEffect)) next = effect.value;
    }
    if (next === value && next.wrap) {
      if (Date.now() - next.wrap.at > 10000) {
        return { composing: next.composing, wrap: null };
      }
      if (tr.docChanged) {
        // Keep wrap only when the browser clears the selection in an empty edit
        // right before committing the fullwidth pair character at wrap.from.
        let count = 0;
        let keep = false;
        tr.changes.iterChanges((fromA, _toA, _fromB, _toB, inserted) => {
          count += 1;
          if (count === 1 && fromA === next.wrap.from && inserted.length === 0) keep = true;
        });
        if (!keep || count !== 1) {
          return { composing: next.composing, wrap: null };
        }
      } else if (tr.selection && !next.composing) {
        return { composing: false, wrap: null };
      }
    }
    return next;
  },
});

/* Phosphor "text-t" (regular) — MIT, (c) 2015-present Phosphor */
const FAIRCOPY_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="currentColor"><path d="M208,56V88a8,8,0,0,1-16,0V64H136V192h24a8,8,0,0,1,0,16H96a8,8,0,0,1,0-16h24V64H64V88a8,8,0,0,1-16,0V56a8,8,0,0,1,8-8H200A8,8,0,0,1,208,56Z"/></svg>';

export default class FaircopyPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    const s = t();
    addIcon('faircopy-format', FAIRCOPY_ICON);
    this.addSettingTab(new FaircopySettingTab(this.app, this));
    this.addRibbonIcon('faircopy-format', s.ribbonFormat, () => this.runFormat());

    this.addCommand({
      id: 'format-document',
      name: s.cmdFormatDocument,
      editorCallback: (editor) => this.runFormat(editor),
    });
    this.addCommand({
      id: 'format-selection',
      name: s.cmdFormatSelection,
      editorCallback: (editor) => this.formatSelection(editor),
    });
    this.addCommand({
      id: 'format-tables',
      name: s.cmdFormatTables,
      editorCallback: (editor) => this.formatTables(editor),
    });
    this.addCommand({
      id: 'format-folder',
      name: s.cmdFormatFolder,
      callback: () => this.formatFolder(),
    });
    this.addCommand({
      id: 'format-vault',
      name: s.cmdFormatVault,
      callback: () => this.formatVault(),
    });
    this.addCommand({
      id: 'sort-yaml-keys',
      name: s.cmdSortYaml,
      editorCallback: (editor) => this.transformYaml(editor),
    });
    this.addCommand({
      id: 'toggle-ignore-file',
      name: s.cmdToggleIgnoreFile,
      callback: () => this.toggleIgnore('file'),
    });
    this.addCommand({
      id: 'toggle-ignore-folder',
      name: s.cmdToggleIgnoreFolder,
      callback: () => this.toggleIgnore('folder'),
    });
    this.addCommand({
      id: 'paste-plain-text',
      name: s.cmdPastePlain,
      editorCallback: (editor) => this.pastePlainText(editor),
    });
    this.addCommand({
      id: 'shift-heading-up',
      name: s.cmdShiftHeadingUp,
      editorCallback: (editor) => this.shiftHeading(editor, 1),
    });
    this.addCommand({
      id: 'shift-heading-down',
      name: s.cmdShiftHeadingDown,
      editorCallback: (editor) => this.shiftHeading(editor, -1),
    });
    this.addCommand({
      id: 'list-move-up',
      name: s.cmdListMoveUp,
      editorCallback: (editor) => this.moveListItem(editor, -1),
    });
    this.addCommand({
      id: 'list-move-down',
      name: s.cmdListMoveDown,
      editorCallback: (editor) => this.moveListItem(editor, 1),
    });
    this.addCommand({
      id: 'footnote-navigate',
      name: s.cmdFootnoteNavigate,
      editorCallback: (editor) => this.footnoteNavigate(editor),
    });
    this.addCommand({
      id: 'renumber-footnotes',
      name: s.cmdRenumberFootnotes,
      editorCallback: (editor) => this.transformBody(editor, (body) => {
        const fixed = fixLazyFootnoteDefinitions(body);
        const merged = mergeDuplicateFootnoteDefinitions(fixed);
        return formatFootnotes(merged, { renumberFootnotes: true });
      }),
    });
    this.addCommand({
      id: 'lint-footnotes',
      name: s.cmdLintFootnotes,
      editorCallback: (editor) => this.lintFootnotes(editor),
    });

    this.registerEditorExtension(this.buildEditorExtensions());
    this.registerEvent(this.app.workspace.on('editor-paste', (event, editor) => this.onPaste(event, editor)));
  }

  onunload() {
    if (typeof removeIcon === 'function') removeIcon('faircopy-format');
  }

  async loadSettings() {
    const saved = (await this.loadData()) || {};
    const next = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (saved[key] !== undefined) next[key] = saved[key];
    }
    if (saved.typingHelper === undefined && saved.easyTyping === false) {
      next.typingHelper = false;
    }
    this.settings = next;
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  getEditor() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view ? view.editor : null;
  }

  activeFile() {
    const workspace = this.app && this.app.workspace;
    return workspace && typeof workspace.getActiveFile === 'function' ? workspace.getActiveFile() : null;
  }

  // Replace only the changed span so undo, scroll and cursor survive.
  applyText(editor, before, after) {
    if (before === after) return false;
    if (typeof editor.offsetToPos !== 'function') {
      editor.setValue(after);
      return true;
    }
    let start = 0;
    const max = Math.min(before.length, after.length);
    while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
    let endBefore = before.length;
    let endAfter = after.length;
    while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
      endBefore -= 1;
      endAfter -= 1;
    }
    editor.replaceRange(after.slice(start, endAfter), editor.offsetToPos(start), editor.offsetToPos(endBefore));
    return true;
  }

  formatOptions() {
    return {
      capitalizeHeadings: Boolean(this.settings.capitalizeHeadings),
      cjkInnerSpace: Boolean(this.settings.removeCjkInnerSpace),
      maxTableWidth: Number(this.settings.maxTableWidth) || 40,
    };
  }

  // file: the TFile being formatted; undefined means the active file.
  formatText(text, file) {
    const h1 = firstH1(splitFrontmatter(text).body);
    const yamlFormatter = this.settings.formatFrontmatter
      ? (yaml) => this.formatYaml(yaml, file, h1)
      : null;
    return formatDocument(text, this.formatOptions(), yamlFormatter);
  }

  formatYaml(yamlText, file, h1) {
    let data;
    try {
      data = parseYaml(yamlText);
    } catch {
      return yamlText;
    }
    if (!isPlainObject(data)) return yamlText;

    if (data.tags !== undefined) {
      const clean = (tag) => String(tag).trim().replace(/^#+/, '');
      if (Array.isArray(data.tags)) {
        data.tags = [
          ...new Set(
            data.tags
              .filter((tag) => tag !== null && tag !== undefined)
              .map(clean)
              .filter(Boolean),
          ),
        ];
      } else if (typeof data.tags === 'string') {
        data.tags = [...new Set(data.tags.split(/[,，\s]+/).map(clean).filter(Boolean))];
      }
    }
    const target = file === undefined ? this.activeFile() : file;
    const title = h1 ? h1.trim() : target && target.basename;
    if (title && data.title === undefined) data.title = title;

    data = sortDeep(data);
    // Only tags: aliases and other lists can carry meaningful order.
    if (Array.isArray(data.tags)) data.tags = [...data.tags].sort();

    try {
      return stringifyYaml(data).trimEnd();
    } catch {
      return yamlText;
    }
  }

  runFormat(editor) {
    const s = t();
    const target = editor || this.getEditor();
    if (!target) {
      new Notice(s.noticeNoActiveNote);
      return;
    }
    const before = target.getValue();
    if (!this.applyText(target, before, this.formatText(before))) {
      new Notice(s.noticeNoChanges);
      return;
    }
    new Notice(s.noticeFormatted);
  }

  formatSelection(editor) {
    if (!editor) return;
    const selection = typeof editor.getSelection === 'function' ? editor.getSelection() : '';
    if (!selection) {
      this.runFormat(editor);
      return;
    }
    if (typeof editor.replaceSelection !== 'function') return;
    const opts = this.formatOptions();
    const hasNewline = selection.includes('\n') || selection.includes('\r');
    if (!hasNewline) {
      const lead = selection.match(/^[ \t]*/)[0];
      const trail = selection.match(/[ \t]*$/)[0];
      const inner = selection.slice(lead.length, selection.length - trail.length);
      if (!inner) return;
      let formatted = formatBody(inner, opts);
      if (formatted.endsWith('\n')) formatted = formatted.slice(0, -1);
      editor.replaceSelection(lead + formatted + trail);
      return;
    }
    // Format selection directly as body text so `---` horizontal rules inside a
    // selection are never mistaken for YAML frontmatter.
    let formatted = formatBody(selection, opts);
    formatted = formatTables(formatted, opts);
    formatted = formatFootnotes(formatted, opts);
    if (!selection.endsWith('\n') && !selection.endsWith('\r') && formatted.endsWith('\n')) {
      formatted = formatted.slice(0, -1);
    }
    editor.replaceSelection(formatted);
  }

  showConfirm(title, message, onConfirm) {
    const s = t();
    const modal = new Modal(this.app);
    modal.titleEl.setText(title);
    modal.contentEl.createEl('p', { text: message });
    new Setting(modal.contentEl)
      .addButton((button) => button.setButtonText(s.btnCancel).onClick(() => modal.close()))
      .addButton((button) =>
        button
          .setButtonText(s.btnStart)
          .setCta()
          .onClick(async () => {
            modal.close();
            await onConfirm();
          }),
      );
    modal.open();
  }

  isIgnored(path) {
    const target = normalizePath(path);
    if (!target) return false;
    const list = Array.isArray(this.settings.ignoredPaths) ? this.settings.ignoredPaths : [];
    return list.some((prefix) => {
      const entry = normalizePath(prefix);
      if (!entry) return false;
      return target === entry || target.startsWith(`${entry}/`);
    });
  }

  formatVault() {
    const s = t();
    const files = this.app.vault.getMarkdownFiles().filter((file) => !this.isIgnored(file.path));
    this.batchFormat(files, s.confirmVaultTitle, s.confirmVaultMessage(files.length), s.batchLabelVault);
  }

  formatFolder() {
    const s = t();
    const active = this.app.workspace.getActiveFile();
    if (!active) {
      new Notice(s.noticeNoActiveNote);
      return;
    }
    const folder = active.parent;
    if (!folder) {
      new Notice(s.noticeNoFolder);
      return;
    }
    const isRoot = typeof folder.isRoot === 'function' ? folder.isRoot() : !folder.path || folder.path === '/';
    const prefix = isRoot ? '' : `${folder.path}/`;
    const folderLabel = isRoot ? '/' : folder.path;
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path.startsWith(prefix))
      .filter((file) => !this.isIgnored(file.path));
    this.batchFormat(files, s.confirmFolderTitle, s.confirmFolderMessage(folderLabel, files.length), s.batchLabelFolder);
  }

  batchFormat(files, title, message, label) {
    const s = t();
    if (files.length === 0) {
      new Notice(s.noticeNoFiles);
      return;
    }
    this.showConfirm(title, message, async () => {
      let changed = 0;
      let failed = 0;
      for (const file of files) {
        try {
          let didChange = false;
          await this.app.vault.process(file, (before) => {
            const after = this.formatText(before, file);
            didChange = after !== before;
            return after;
          });
          if (didChange) changed += 1;
        } catch (error) {
          failed += 1;
          console.error('Faircopy: failed to format', file.path, error);
        }
      }
      new Notice(s.noticeBatchDone(label, changed, failed));
    });
  }

  async toggleIgnore(kind) {
    const s = t();
    const active = this.app.workspace.getActiveFile();
    if (!active) {
      new Notice(s.noticeNoActiveNote);
      return;
    }
    let path = normalizePath(active.path);
    if (kind === 'folder') {
      const folder = active.parent;
      const isRoot = !folder
        || (typeof folder.isRoot === 'function' ? folder.isRoot() : !folder.path || folder.path === '/');
      if (isRoot) {
        new Notice(s.noticeCannotIgnoreRoot);
        return;
      }
      path = `${normalizePath(folder.path)}/`;
    }
    const targetNorm = normalizePath(path);
    const list = Array.isArray(this.settings.ignoredPaths) ? [...this.settings.ignoredPaths] : [];
    const index = list.findIndex((entry) => normalizePath(entry) === targetNorm);
    if (index >= 0) {
      list.splice(index, 1);
      new Notice(s.noticeUnignored(path));
    } else {
      list.push(path);
      new Notice(s.noticeIgnored(path));
    }
    this.settings.ignoredPaths = list;
    await this.saveSettings();
  }

  async pastePlainText(editor) {
    if (!editor) return;
    const s = t();
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        new Notice(s.noticeClipboardEmpty);
        return;
      }
      editor.replaceSelection(text);
    } catch {
      new Notice(s.noticeClipboardError);
    }
  }

  transformBody(editor, transform) {
    if (!editor) return false;
    const text = editor.getValue();
    const { yaml, body, hasYaml, leadingBlankAfterYaml, closeDelim, bom } = splitFrontmatter(text);
    const next = joinFrontmatter(yaml, transform(body), leadingBlankAfterYaml, hasYaml, closeDelim, bom);
    const changed = this.applyText(editor, text, next);
    if (!changed) new Notice(t().noticeNoChanges);
    return changed;
  }

  transformYaml(editor) {
    if (!editor) return;
    const s = t();
    const text = editor.getValue();
    const { yaml, body, hasYaml, leadingBlankAfterYaml, closeDelim, bom } = splitFrontmatter(text);
    if (!hasYaml) {
      new Notice(s.noticeNoFrontmatter);
      return;
    }
    const h1 = firstH1(body);
    const next = joinFrontmatter(this.formatYaml(yaml, undefined, h1), body, leadingBlankAfterYaml, true, closeDelim, bom);
    if (!this.applyText(editor, text, next)) new Notice(s.noticeNoChanges);
  }

  shiftHeading(editor, delta) {
    if (!editor) return;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) {
      new Notice(t().noticeNotHeading);
      return;
    }
    const line = editor.getLine(cursor.line);
    const next = shiftHeadingLine(line, delta);
    if (next === line) {
      new Notice(t().noticeNotHeading);
      return;
    }
    editor.setLine(cursor.line, next);
    editor.setCursor({ line: cursor.line, ch: next.length });
  }

  formatTables(editor) {
    if (!editor) return;
    const before = editor.getValue();
    const { yaml, body, hasYaml, leadingBlankAfterYaml, closeDelim, bom } = splitFrontmatter(before);
    const next = joinFrontmatter(yaml, formatTables(body, this.formatOptions()), leadingBlankAfterYaml, hasYaml, closeDelim, bom);
    if (!this.applyText(editor, before, next)) {
      new Notice(t().noticeTablesUnchanged);
    }
  }

  insertFootnote(editor) {
    if (!editor) return;
    const before = editor.getValue();
    const { body } = splitFrontmatter(before);
    const numericIds = [];
    for (const id of collectFootnoteRefs(body)) {
      if (/^\d+$/.test(id)) numericIds.push(Number(id));
    }
    const bodyLines = body.split('\n');
    const protectedKinds = computeProtectedLines(bodyLines);
    for (let i = 0; i < bodyLines.length; i += 1) {
      if (protectedKinds[i] !== null) continue;
      const defMatch = bodyLines[i].match(/^\[\^(\d+)\]:/);
      if (defMatch) numericIds.push(Number(defMatch[1]));
    }
    const next = numericIds.length ? Math.max(...numericIds) + 1 : 1;
    const cursor = editor.getCursor();
    const lines = before.split('\n');
    let offset = 0;
    for (let i = 0; i < cursor.line; i += 1) offset += lines[i].length + 1;
    offset += cursor.ch;

    const withRef = `${before.slice(0, offset)}[^${next}]${before.slice(offset)}`;
    const trimmed = withRef.replace(/\n+$/, '');
    const lastLine = trimmed.split('\n').pop() || '';
    const sep = /^\[\^[^\]\s]+\]:/.test(lastLine) ? '\n' : '\n\n';
    const defPrefix = `[^${next}]: `;
    const after = `${trimmed}${sep}${defPrefix}`;
    this.applyText(editor, before, after);
    const afterLines = after.split('\n');
    editor.setCursor({ line: afterLines.length - 1, ch: defPrefix.length });
  }

  editorFromView(view) {
    if (editorInfoField && view && view.state) {
      const info = view.state.field(editorInfoField, false);
      if (info && info.editor) return info.editor;
    }
    return this.getEditor();
  }

  // CodeMirror extensions scoped to each editor: keys go to the editor that owns them,
  // and typing rules see IME-committed text instead of keydown 'Process'.
  buildEditorExtensions() {
    const run = (handler) => (view) => {
      if (view.composing || !this.settings.typingHelper) return false;
      const editor = this.editorFromView(view);
      return editor ? Boolean(handler(editor)) : false;
    };
    const keys = keymap.of([
      {
        key: 'Tab',
        run: run((editor) => this.handleCodeTab(editor)
          || this.handleTableTab(editor, false)
          || this.handleListTab(editor, false)
          || this.handleTabout(editor)),
      },
      {
        key: 'Shift-Tab',
        run: run((editor) => this.handleTableTab(editor, true) || this.handleListTab(editor, true)),
      },
      {
        key: 'Enter',
        run: run((editor) => this.handleCodeEnter(editor)
          || this.handleTableEnter(editor)
          || this.handleListEnter(editor)),
      },
      {
        key: 'Backspace',
        run: run((editor) => this.handleBackspace(editor)),
      },
    ]);
    const ime = EditorView.domEventHandlers({
      compositionstart: (_event, view) => {
        const sel = view.state.selection.main;
        view.dispatch({
          effects: imeEffect.of({
            composing: true,
            wrap: sel.empty ? null : { from: sel.from, text: view.state.sliceDoc(sel.from, sel.to), at: Date.now() },
          }),
        });
        return false;
      },
      compositionend: (_event, view) => {
        const cur = view.state.field(imeField, false);
        view.dispatch({
          effects: imeEffect.of({ composing: false, wrap: cur ? cur.wrap : null }),
        });
        setTimeout(() => {
          try {
            if (view.dom && !view.dom.isConnected) return;
            const latest = view.state.field(imeField, false);
            if (latest && !latest.composing && latest.wrap) {
              view.dispatch({ effects: imeEffect.of({ composing: false, wrap: null }) });
            }
          } catch {
            // view already destroyed
          }
        }, 100);
        return false;
      },
    });
    return [imeField, Prec.highest(keys), ime, EditorState.transactionFilter.of((tr) => this.filterTyping(tr))];
  }

  filterTyping(tr) {
    if ((!this.settings.typingHelper && !this.settings.digitLetterSpace) || !tr.docChanged) return tr;
    const isInput = tr.isUserEvent('input.type');
    const isDelete = tr.isUserEvent('delete.backward');
    if (!isInput && !isDelete) return tr;
    const isCompose = isInput && tr.isUserEvent('input.type.compose');
    const changes = [];
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ fromA, toA, text: inserted.toString() }));
    if (changes.length !== 1) return tr;
    const { fromA, toA, text } = changes[0];
    const state = tr.startState;
    const sel = state.selection.main;

    if (isDelete) {
      if (!this.settings.typingHelper || text !== '' || toA - fromA !== 1 || !sel.empty) return tr;
      const close = PAIRS[state.sliceDoc(fromA, toA)];
      if (close && state.sliceDoc(toA, toA + close.length) === close) {
        return {
          changes: { from: fromA, to: toA + close.length },
          selection: { anchor: fromA },
          userEvent: 'delete.backward',
          scrollIntoView: tr.scrollIntoView,
          effects: tr.effects,
        };
      }
      return tr;
    }

    const line = state.doc.lineAt(fromA);
    const ch = fromA - line.from;
    const beforeText = line.text.slice(0, ch);
    const afterText = line.text.slice(ch);
    const inProtected = () => insideCode(docLinesBefore(state.doc, line.number), beforeText, afterText);

    const imeState = state.field(imeField, false);
    const wrap = imeState && imeState.wrap && Date.now() - imeState.wrap.at <= 10000 ? imeState.wrap : null;
    if (wrap && fromA === wrap.from && this.settings.typingHelper) {
      const close = [...text].length === 1 ? PAIRS[text] : null;
      if (close && !inProtected()) {
        const anchor = fromA + text.length;
        return {
          changes: { from: fromA, to: toA, insert: text + wrap.text + close },
          selection: { anchor, head: anchor + wrap.text.length },
          userEvent: 'input.type',
          scrollIntoView: tr.scrollIntoView,
          effects: [...tr.effects, imeEffect.of({ composing: false, wrap: null })],
        };
      }
    }

    // Never interfere with active IME composition (e.g. pinyin letters after digits).
    if (isCompose) return tr;

    if ([...text].length !== 1) return tr;

    if (!sel.empty && fromA === sel.from && toA === sel.to) {
      const close = this.settings.typingHelper ? PAIRS[text] : null;
      if (!close || inProtected()) return tr;
      const inner = state.sliceDoc(sel.from, sel.to);
      const anchor = sel.from + text.length;
      return {
        changes: { from: sel.from, to: sel.to, insert: text + inner + close },
        selection: { anchor, head: anchor + inner.length },
        userEvent: 'input.type',
        scrollIntoView: tr.scrollIntoView,
        effects: tr.effects,
      };
    }
    if (fromA !== toA) return tr;

    let edit = this.settings.typingHelper
      ? computeTypingEdit(beforeText, afterText, text)
      : null;
    if (!edit && this.settings.digitLetterSpace
      && needDigitLetterSpace(beforeText, text, this.settings.spaceExceptions)) {
      edit = { deleteBefore: 0, deleteAfter: 0, insert: ' ' + text, cursor: 2 };
    }
    if (!edit || inProtected()) return tr;
    const from = fromA - edit.deleteBefore;
    return {
      changes: { from, to: fromA + edit.deleteAfter, insert: edit.insert },
      selection: { anchor: from + edit.cursor },
      userEvent: 'input.type',
      scrollIntoView: tr.scrollIntoView,
      effects: tr.effects,
    };
  }

  inFencedBody(editor, lineNo) {
    let fence = null;
    for (let i = 0; i < lineNo; i += 1) fence = nextFenceState(fence, editor.getLine(i));
    if (!fence) return false;
    return nextFenceState(fence, editor.getLine(lineNo) ?? '') !== null;
  }

  inlineCodeSpan(line, ch) {
    const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const from = m.index + m[1].length;
      const to = from + m[2].length;
      if (ch >= from && ch <= to) return { from, to, end: to + m[1].length };
      if (m.index > ch) break;
    }
    return null;
  }

  handleCodeTab(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) {
      const unit = this.indentUnit();
      editor.replaceRange(unit, cursor);
      editor.setCursor({ line: cursor.line, ch: cursor.ch + unit.length });
      return true;
    }
    const span = this.inlineCodeSpan(editor.getLine(cursor.line) ?? '', cursor.ch);
    if (span) {
      editor.setCursor({ line: cursor.line, ch: span.end });
      return true;
    }
    return false;
  }

  handleCodeEnter(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (!this.inFencedBody(editor, cursor.line)) return false;
    const indent = (editor.getLine(cursor.line) ?? '').match(/^[ \t]*/)[0];
    editor.replaceRange('\n' + indent, cursor);
    editor.setCursor({ line: cursor.line + 1, ch: indent.length });
    return true;
  }

  handleTabout(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const line = editor.getLine(cursor.line) ?? '';
    const next = line[cursor.ch];
    const closers = new Set([')', ']', '}', '>', '」', '』', '”', '’', '》', '）']);
    if (closers.has(next)) {
      editor.setCursor({ line: cursor.line, ch: cursor.ch + 1 });
      return true;
    }
    return false;
  }

  onPaste(event, editor) {
    if (event.defaultPrevented || !editor || !this.settings.typingHelper) return;
    const clipboard = event.clipboardData;
    if (!clipboard || typeof clipboard.getData !== 'function') return;
    // Leave rich HTML and file/image pastes to Obsidian's built-in handler.
    if ((clipboard.files && clipboard.files.length > 0) || clipboard.getData('text/html')) return;
    const original = clipboard.getData('text/plain');
    if (!original || this.cursorInCode(editor)) return;
    let text = cleanPastedPunctuation(original);
    text = this.smartPasteText(editor, text);
    if (text === original) return;
    event.preventDefault();
    editor.replaceSelection(text);
  }

  smartPasteText(editor, text) {
    if (!text.includes('\n')) return text;
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return text;
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line) ?? '';
    if (cursor.ch !== line.length) return text;
    const LIST = /^(\s*)([-*+] \[.\]|[-*+]|\d+\.)\s/;
    const listMatch = line.match(LIST);
    const quoteMatch = listMatch ? null : line.match(/^(\s*)((?:>[ \t]*)+)/);
    if (!listMatch && !quoteMatch) return text;
    const indent = (listMatch || quoteMatch)[1];
    const rawMarker = listMatch ? listMatch[2] : quoteMatch[2].trimEnd();
    const unit = this.indentUnit();
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let min = Infinity;
    for (const l of lines) if (!/^\s*$/.test(l)) min = Math.min(min, l.match(/^\s*/)[0].length);
    if (!Number.isFinite(min)) min = 0;
    let pasteList = true;
    for (const l of lines) {
      if (LIST.test(l) || /^\s*$/.test(l)) continue;
      if (l.match(/^\s*/)[0].length < min + 2) { pasteList = false; break; }
    }
    let currentMarker = listMatch && /^[-*+] \[.\]$/.test(rawMarker)
      ? `${rawMarker[0]} [ ]`
      : rawMarker;
    return lines.map((l, i) => {
      const tText = l.substring(min).replace(/\t/g, unit);
      if (pasteList && listMatch) {
        if (i === 0) return tText.replace(/^([-*+] \[.\]|[-*+]|\d+\.)\s/, '');
        return indent + tText;
      }
      if (i === 0) return tText;
      if (listMatch && /^\d+\.$/.test(currentMarker)) {
        currentMarker = nextListMarker(currentMarker);
      }
      return `${indent}${currentMarker} ${tText}`;
    }).join('\n');
  }

  handleBackspace(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    const n = cursor.line;
    if (this.inFencedBody(editor, n)) return false;
    const line = editor.getLine(n) ?? '';
    if (cursor.ch !== line.length) return false;
    const listEmpty = line.match(/^\s*([-*+]|\d+\.) $/);
    const quoteEmpty = line.match(/^(\s*)((?:>[ \t]*)+)$/);
    if (!listEmpty && !quoteEmpty) return false;
    const prev = n > 0 ? editor.getLine(n - 1) : null;
    const lineEnd = { line: n, ch: line.length };
    const joinPrev = () => {
      editor.replaceRange('', { line: n - 1, ch: prev.length }, lineEnd);
      editor.setCursor({ line: n - 1, ch: prev.length });
    };
    const clearLine = (insert = '') => {
      editor.replaceRange(insert, { line: n, ch: 0 }, lineEnd);
      editor.setCursor({ line: n, ch: insert.length });
    };
    if (quoteEmpty) {
      const ind = quoteEmpty[1];
      const markers = quoteEmpty[2].match(/>/g) || [];
      const level = markers.length;
      if (level > 1) {
        const spaced = quoteEmpty[2].includes('> >');
        const lower = ind + (spaced ? '> '.repeat(level - 1) : `${'>'.repeat(level - 1)} `);
        const pm = prev !== null ? prev.match(/^(\s*)((?:>[ \t]*)+)$/) : null;
        if (pm && pm[1] === ind && (pm[2].match(/>/g) || []).length === level) {
          const ins = `${lower}\n${lower}`;
          editor.replaceRange(ins, { line: n - 1, ch: 0 }, lineEnd);
          editor.setCursor({ line: n, ch: lower.length });
        } else {
          clearLine(lower);
        }
      } else if (prev !== null && /^\s*>+/.test(prev)) {
        joinPrev();
      } else {
        clearLine();
      }
      return true;
    }

    const shouldJoin = prev !== null && /^\s*([-*+]|\d+\.)\s/.test(prev);
    const num = line.match(/^(\s*)(\d+)\.\s/);
    if (num) {
      let expected = Number(num[2]) + 1;
      const renumbered = [];
      let lastK = n;
      for (let k = n + 1; k < editor.lineCount(); k += 1) {
        const lineText = editor.getLine(k);
        const nm = lineText.match(/^(\s*)(\d+)\.\s/);
        if (!nm || nm[1] !== num[1] || Number(nm[2]) !== expected) break;
        renumbered.push(`${nm[1]}${expected - 1}. ${lineText.slice(nm[0].length)}`);
        lastK = k;
        expected += 1;
      }
      if (renumbered.length > 0) {
        // Apply deletion + renumbering in one edit so a single Undo reverts everything.
        const fromPos = shouldJoin ? { line: n - 1, ch: prev.length } : { line: n, ch: 0 };
        const toPos = { line: lastK, ch: editor.getLine(lastK).length };
        editor.replaceRange(`\n${renumbered.join('\n')}`, fromPos, toPos);
        editor.setCursor(shouldJoin ? { line: n - 1, ch: prev.length } : { line: n, ch: 0 });
        return true;
      }
    }
    if (shouldJoin) joinPrev();
    else clearLine();
    return true;
  }

  cursorInCode(editor) {
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line) ?? '';
    return insideCode(editorLinesBefore(editor, cursor.line), line.slice(0, cursor.ch), line.slice(cursor.ch));
  }

  indentUnit() {
    const vault = this.app && this.app.vault;
    const get = (key) => (vault && typeof vault.getConfig === 'function' ? vault.getConfig(key) : undefined);
    if (get('useTab') === true) return '\t';
    return ' '.repeat(Number(get('tabSize')) || 2);
  }

  handleListTab(editor, outdent) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const line = editor.getLine(cursor.line);
    const match = line.match(/^(\s*)([-*+]|\d+\.)\s+/);
    if (!match) return false;
    const indent = match[1];
    const unit = this.indentUnit();
    if (outdent) {
      if (!indent) return false;
      const width = indent.endsWith('\t') ? 1 : Math.min(indent.length, unit === '\t' ? 4 : unit.length);
      editor.setLine(cursor.line, indent.slice(0, indent.length - width) + line.slice(indent.length));
      editor.setCursor({ line: cursor.line, ch: Math.max(0, cursor.ch - width) });
      return true;
    }
    if (cursor.ch < indent.length) return false;
    editor.setLine(cursor.line, indent + unit + line.slice(indent.length));
    editor.setCursor({ line: cursor.line, ch: cursor.ch + unit.length });
    return true;
  }

  handleListEnter(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const line = editor.getLine(cursor.line);
    const task = line.match(/^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$/);
    if (task) {
      if (cursor.ch < task[1].length) return false;
      const parts = task[1].match(/^(\s*)([-*+])\s+/);
      if (task[2].trim() === '') {
        editor.setLine(cursor.line, parts[1]);
        editor.setCursor({ line: cursor.line, ch: parts[1].length });
        return true;
      }
      const nextPrefix = `${parts[1]}${parts[2]} [ ] `;
      editor.replaceRange(`\n${nextPrefix}`, cursor);
      editor.setCursor({ line: cursor.line + 1, ch: nextPrefix.length });
      return true;
    }

    const match = line.match(/^(\s*)([-*+]|\d+\.)(\s+)(.*)$/);
    if (!match) return false;
    const markerEnd = match[1].length + match[2].length + match[3].length;
    if (cursor.ch < markerEnd) return false;
    if (match[4].trim() === '') {
      editor.setLine(cursor.line, match[1]);
      editor.setCursor({ line: cursor.line, ch: match[1].length });
      return true;
    }
    const marker = nextListMarker(match[2]);
    editor.replaceRange(`\n${match[1]}${marker} `, cursor);
    editor.setCursor({ line: cursor.line + 1, ch: `${match[1]}${marker} `.length });
    return true;
  }

  handleTableTab(editor, outdent) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const line = editor.getLine(cursor.line);
    if (!isTableLine(line)) return false;
    const starts = tableCellStarts(line);
    if (starts.length === 0) return false;

    let currentIdx = 0;
    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] < cursor.ch) currentIdx = i;
    }

    if (outdent) {
      if (currentIdx > 0) {
        editor.setCursor({ line: cursor.line, ch: cellStart(line, starts[currentIdx - 1]) });
        return true;
      }
      let prevLineNo = cursor.line - 1;
      if (prevLineNo >= 0 && isTableSeparatorRow(editor.getLine(prevLineNo)) && prevLineNo - 1 >= 0 && isTableLine(editor.getLine(prevLineNo - 1))) {
        prevLineNo -= 1;
      }
      if (prevLineNo >= 0 && isTableLine(editor.getLine(prevLineNo))) {
        const prevLine = editor.getLine(prevLineNo);
        const prevStarts = tableCellStarts(prevLine);
        if (prevStarts.length > 0) {
          editor.setCursor({ line: prevLineNo, ch: cellStart(prevLine, prevStarts[prevStarts.length - 1]) });
          return true;
        }
      }
      return false;
    }

    const nextPipe = starts.find((position) => position > cursor.ch);
    if (nextPipe !== undefined) {
      editor.setCursor({ line: cursor.line, ch: cellStart(line, nextPipe) });
      return true;
    }

    let nextLineNo = cursor.line + 1;
    if (nextLineNo < editor.lineCount() && isTableSeparatorRow(editor.getLine(nextLineNo)) && nextLineNo + 1 < editor.lineCount() && isTableLine(editor.getLine(nextLineNo + 1))) {
      nextLineNo += 1;
    }
    const nextLine = nextLineNo < editor.lineCount() ? editor.getLine(nextLineNo) : '';
    if (isTableLine(nextLine)) {
      const nextStarts = tableCellStarts(nextLine);
      if (nextStarts.length > 0) {
        editor.setCursor({ line: nextLineNo, ch: cellStart(nextLine, nextStarts[0]) });
        return true;
      }
    }
    const indent = (line.match(/^[ \t]*/) || [''])[0];
    const columnCount = Math.max(2, starts.length);
    const newRow = `${indent}|${'  |'.repeat(columnCount)}`;
    editor.replaceRange(`\n${newRow}`, { line: cursor.line, ch: line.length });
    editor.setCursor({ line: cursor.line + 1, ch: indent.length + 2 });
    return true;
  }

  handleTableEnter(editor) {
    if (typeof editor.somethingSelected === 'function' && editor.somethingSelected()) return false;
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const line = editor.getLine(cursor.line);
    if (!isTableLine(line)) return false;

    const starts = tableCellStarts(line);
    let cellIndex = 0;
    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] < cursor.ch) cellIndex = i;
    }
    const nextLine = cursor.line + 1 < editor.lineCount() ? editor.getLine(cursor.line + 1) : '';

    if (isTableLine(nextLine)) {
      const nextStarts = tableCellStarts(nextLine);
      const target = nextStarts[Math.min(cellIndex, nextStarts.length - 1)];
      if (target !== undefined) {
        editor.setCursor({ line: cursor.line + 1, ch: cellStart(nextLine, target) });
        return true;
      }
    }

    // Pressing Enter on an empty last table row exits the table cleanly.
    const cells = parseTableRow(line);
    if (!isTableSeparatorRow(line) && cells.length > 0 && cells.every((cell) => cell === '')) {
      editor.setLine(cursor.line, '');
      editor.setCursor({ line: cursor.line, ch: 0 });
      return true;
    }

    const indent = (line.match(/^[ \t]*/) || [''])[0];
    const columnCount = Math.max(2, starts.length);
    const newRow = `${indent}|${'  |'.repeat(columnCount)}`;
    editor.replaceRange(`\n${newRow}`, { line: cursor.line, ch: line.length });
    editor.setCursor({ line: cursor.line + 1, ch: indent.length + 2 });
    return true;
  }

  listItemIndent(line) {
    const match = String(line ?? '').match(/^(\s*)([-*+]|\d+\.)\s+/);
    return match ? match[1].length : -1;
  }

  isListBlockBoundary(line, indent) {
    const raw = String(line ?? '');
    if (raw.trim() === '') return true;
    if (nextFenceState(null, raw) !== null) return true;
    if (/^\s{0,3}(?:#{1,6}(?:\s|$)|>|\[\^[^\]\s]+\]:)/.test(raw)) return true;
    if (isThematicBreak(raw) || isTableLine(raw)) return true;
    const leading = (raw.match(/^[ \t]*/) || [''])[0].length;
    return leading <= indent;
  }

  listBlockEnd(lines, index, indent) {
    let end = index + 1;
    while (end < lines.length) {
      const nextIndent = this.listItemIndent(lines[end]);
      if (nextIndent >= 0 && nextIndent <= indent) break;
      if (nextIndent < 0 && this.isListBlockBoundary(lines[end], indent)) break;
      end += 1;
    }
    return end;
  }

  findListSibling(lines, index, direction, indent) {
    const start = direction > 0 ? this.listBlockEnd(lines, index, indent) : index - 1;
    for (let i = start; i >= 0 && i < lines.length; i += direction) {
      const line = lines[i];
      if (line.trim() === '') return -1;
      const nextIndent = this.listItemIndent(line);
      if (nextIndent === indent) return i;
      if (nextIndent >= 0 && nextIndent < indent) return -1;
      if (nextIndent < 0 && this.isListBlockBoundary(line, indent)) return -1;
    }
    return -1;
  }

  moveListItem(editor, direction) {
    const cursor = editor.getCursor();
    if (this.inFencedBody(editor, cursor.line)) return false;
    const lines = editor.getValue().split('\n');
    const indent = this.listItemIndent(lines[cursor.line]);
    if (indent < 0) return false;
    const start = cursor.line;
    const end = this.listBlockEnd(lines, start, indent);
    const sibling = this.findListSibling(lines, start, direction, indent);
    if (sibling < 0) return false;
    const siblingEnd = this.listBlockEnd(lines, sibling, indent);
    const current = lines.slice(start, end);
    const other = lines.slice(sibling, siblingEnd);
    if (sibling > start) {
      lines.splice(sibling, other.length, ...current);
      lines.splice(start, current.length, ...other);
    } else {
      lines.splice(start, current.length, ...other);
      lines.splice(sibling, other.length, ...current);
    }
    const targetLine = sibling > start ? sibling + other.length - current.length : sibling;
    this.applyText(editor, editor.getValue(), lines.join('\n'));
    editor.setCursor({ line: targetLine, ch: cursor.ch });
    return true;
  }

  footnoteRefAt(line, ch) {
    for (const match of line.matchAll(/\[\^([^\]\s]+)\]/g)) {
      const end = match.index + match[0].length;
      if (line[end] === ':' && match.index === 0) continue;
      if (ch >= match.index && ch <= end) return match[1];
    }
    return null;
  }

  footnoteNavigate(editor) {
    const s = t();
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line) ?? '';
    const esc = (id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lines = editor.getValue().split('\n');
    const protectedKinds = computeProtectedLines(lines);
    const def = protectedKinds[cursor.line] === null ? line.match(/^\[\^([^\]\s]+)\]:/) : null;
    if (def) {
      const ref = new RegExp(`\\[\\^${esc(def[1])}\\](?!:)`);
      for (let i = 0; i < lines.length; i += 1) {
        if (protectedKinds[i] !== null) continue;
        const text = lines[i];
        const m = text.match(ref);
        if (m && !(m.index === 0 && /^\[\^[^\]]+\]:/.test(text))) {
          editor.setCursor({ line: i, ch: m.index + m[0].length });
          return;
        }
      }
      new Notice(s.noticeFootnoteNoRef);
      return;
    }
    const id = protectedKinds[cursor.line] === null ? this.footnoteRefAt(line, cursor.ch) : null;
    if (id) {
      const target = new RegExp(`^\\[\\^${esc(id)}\\]:`);
      for (let i = 0; i < lines.length; i += 1) {
        if (protectedKinds[i] !== null) continue;
        if (target.test(lines[i])) {
          editor.setCursor({ line: i, ch: lines[i].length });
          return;
        }
      }
      new Notice(s.noticeFootnoteNoDef);
      return;
    }
    this.insertFootnote(editor);
  }

  lintFootnotes(editor) {
    const s = t();
    const { body } = splitFrontmatter(editor.getValue());
    const defs = [];
    const refs = new Set();
    let lazy = 0;
    const lines = body.split('\n');
    const protectedKinds = computeProtectedLines(lines);
    for (let i = 0; i < lines.length; i += 1) {
      if (protectedKinds[i] !== null) continue;
      const line = lines[i];
      const defMatch = line.match(/^\[\^([^\]\s]+)\]:/);
      if (defMatch) {
        defs.push(defMatch[1]);
        if (/^\[\^[^\]\s]+\]:(?=\S)/.test(line)) lazy += 1;
        for (const id of collectFootnoteRefs(line.slice(defMatch[0].length))) refs.add(id);
        continue;
      }
      for (const id of collectFootnoteRefs(line)) refs.add(id);
    }
    const defSet = new Set(defs);
    const missing = [...refs].filter((id) => !defSet.has(id));
    const orphan = [...defSet].filter((id) => !refs.has(id));
    const dup = [...new Set(defs.filter((id, i) => defs.indexOf(id) !== i))];
    const parts = [];
    if (missing.length) parts.push(s.lintMissingDefs(missing.map((id) => `[^${id}]`).join(' ')));
    if (orphan.length) parts.push(s.lintOrphanDefs(orphan.map((id) => `[^${id}]`).join(' ')));
    if (dup.length) parts.push(s.lintDupDefs(dup.map((id) => `[^${id}]`).join(' ')));
    if (lazy) parts.push(s.lintLazyDefs(lazy));
    new Notice(parts.length ? s.noticeFootnotesIssues(parts) : s.noticeFootnotesOk, parts.length ? 8000 : undefined);
    return parts;
  }
}
