// Pure text engine for Faircopy. No Obsidian imports here so it can be
// unit-tested with plain Node.

const CJK = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const FULLWIDTH_CHAR =
  /[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF\uFF01-\uFF60\uFFE0-\uFFE6]/;
const ASCII_WORD = /[A-Za-z0-9]/;

function countQuotePrefix(line) {
  const raw = String(line ?? '');
  const m = raw.match(/^((?:[ \t]*>[ \t]*)*)/);
  const prefix = m ? m[1] : '';
  const depth = (prefix.match(/>/g) || []).length;
  return { depth, rest: raw.slice(prefix.length) };
}

function isEscapedAt(text, index) {
  let bs = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) bs += 1;
  return bs % 2 === 1;
}

function findUnescapedDoubleDollar(text, startIndex = 0) {
  for (let i = startIndex; i < text.length - 1; i += 1) {
    if (text[i] === '$' && text[i + 1] === '$' && !isEscapedAt(text, i)) {
      return i;
    }
  }
  return -1;
}

function nextFenceState(current, line) {
  const raw = String(line ?? '');
  const { depth: quoteDepth, rest: afterQuote } = countQuotePrefix(raw);
  if (current && current.quoteDepth > 0 && quoteDepth < current.quoteDepth) {
    return nextFenceState(null, raw);
  }
  const m = afterQuote.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
  if (!m) return current;
  const char = m[1][0];
  const len = m[1].length;
  const rest = m[2];
  if (!current) {
    if (char === '`' && rest.includes('`')) return null;
    return { char, len, quoteDepth };
  }
  if (
    quoteDepth === (current.quoteDepth ?? 0) &&
    char === current.char &&
    len >= current.len &&
    /^\s*$/.test(rest)
  ) {
    return null;
  }
  return current;
}

function nextMathState(current, line) {
  const raw = String(line ?? '');
  const { depth: quoteDepth, rest } = countQuotePrefix(raw);
  if (current) {
    if (current.quoteDepth > 0 && quoteDepth < current.quoteDepth) {
      return nextMathState(null, raw);
    }
    if (quoteDepth === current.quoteDepth && findUnescapedDoubleDollar(rest) !== -1) {
      return null;
    }
    return current;
  }
  const open = rest.match(/^[ \t]*\$\$/);
  if (!open) return null;
  const openEnd = open[0].length;
  if (findUnescapedDoubleDollar(rest, openEnd) !== -1) return null;
  return { quoteDepth };
}

function isBlockquoteLine(line) {
  return /^ {0,3}>/.test(String(line ?? ''));
}

function isTableStartLine(line) {
  return /^\|/.test(String(line ?? '')) && String(line).includes('|');
}

function isThematicBreak(line) {
  return /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(String(line ?? ''));
}

function computeProtectedLines(lines) {
  const kinds = new Array(lines.length).fill(null);
  let fence = null;
  let math = null;
  let comment = null;
  let prevBlock = 'start';
  let afterBlank = true;

  for (let i = 0; i < lines.length; i += 1) {
    const line = String(lines[i] ?? '');
    const { depth: quoteDepth, rest: afterQuote } = countQuotePrefix(line);

    if (fence && fence.quoteDepth > 0 && quoteDepth < fence.quoteDepth) {
      fence = null;
      prevBlock = 'other';
      afterBlank = false;
    }
    if (math && math.quoteDepth > 0 && quoteDepth < math.quoteDepth) {
      math = null;
      prevBlock = 'other';
      afterBlank = false;
    }

    if (!math && !comment) {
      const nextFence = nextFenceState(fence, line);
      if (fence !== null || nextFence !== null) {
        kinds[i] = 'fence';
        fence = nextFence;
        if (!fence) {
          prevBlock = 'other';
          afterBlank = false;
        }
        continue;
      }
    }

    if (!comment) {
      const nextMath = nextMathState(math, line);
      if (math !== null || nextMath !== null) {
        kinds[i] = 'math';
        math = nextMath;
        if (!math) {
          prevBlock = 'other';
          afterBlank = false;
        }
        continue;
      }
    }

    if (comment) {
      kinds[i] = 'comment';
      if ((comment === 'html' && line.includes('-->')) || (comment === 'obsidian' && line.includes('%%'))) {
        comment = null;
        prevBlock = 'other';
        afterBlank = false;
      }
      continue;
    }

    if (/^[ \t]*<!--/.test(afterQuote) && !afterQuote.includes('-->')) {
      kinds[i] = 'comment';
      comment = 'html';
      continue;
    }
    if (/^[ \t]*%%/.test(afterQuote)) {
      const idx = afterQuote.indexOf('%%');
      if (!afterQuote.includes('%%', idx + 2)) {
        kinds[i] = 'comment';
        comment = 'obsidian';
        continue;
      }
    }

    if (line.trim() === '') {
      afterBlank = true;
      continue;
    }

    if (/^(?: {4}|\t)/.test(line)) {
      if (
        prevBlock === 'indented-code' ||
        (afterBlank && prevBlock !== 'list' && prevBlock !== 'footnote') ||
        (!afterBlank && prevBlock === 'other')
      ) {
        kinds[i] = 'indented-code';
        prevBlock = 'indented-code';
        afterBlank = false;
        continue;
      }
      afterBlank = false;
      continue;
    }

    afterBlank = false;
    if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line)) {
      prevBlock = 'list';
    } else if (/^\[\^[^\]\s]+\]:/.test(line)) {
      prevBlock = 'footnote';
    } else if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line) || isThematicBreak(line) || isBlockquoteLine(line)) {
      prevBlock = 'other';
    } else {
      prevBlock = 'paragraph';
    }
  }

  // Blank lines strictly between indented-code lines belong to that code block.
  for (let i = 0; i < lines.length; i += 1) {
    if (kinds[i] !== null || String(lines[i] ?? '').trim() !== '') continue;
    let prev = i - 1;
    while (prev >= 0 && String(lines[prev] ?? '').trim() === '' && kinds[prev] === null) prev -= 1;
    let next = i + 1;
    while (next < lines.length && String(lines[next] ?? '').trim() === '' && kinds[next] === null) next += 1;
    if (prev >= 0 && next < lines.length && kinds[prev] === 'indented-code' && kinds[next] === 'indented-code') {
      kinds[i] = 'indented-code';
    }
  }

  return kinds;
}

// Unambiguously fullwidth CJK punctuation: never surrounded by spaces.
const STRICT_CJK_PUNCT = '，。！？；：、（）【】《》「」『』～〈〉〔〕［］｛｝';
const STRICT_CJK_PUNCT_CLASS = `[${STRICT_CJK_PUNCT}]`;
const STRICT_CJK_PUNCT_CHAR = new RegExp(STRICT_CJK_PUNCT_CLASS);
// Punctuation shared with Western typography: only strip adjacent spaces next to CJK.
const SHARED_PUNCT = '“”‘’…—·';
const SHARED_PUNCT_CLASS = `[${SHARED_PUNCT}]`;
const CJK_CORE_CLASS = '\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF';
const CJK_OR_STRICT_CLASS = `${CJK_CORE_CLASS}${STRICT_CJK_PUNCT}`;
const CJK_SPACE_CLASS =
  '\\u3000-\\u303F\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF';
const CJK_SPACE_PAIR = new RegExp(
  `([${CJK_SPACE_CLASS}])[ \\t\\u3000]+(?=[${CJK_SPACE_CLASS}])`,
  'g',
);
const AFTER_CJK_PUNCT = new RegExp(`(${STRICT_CJK_PUNCT_CLASS})[ \\t\\u3000]+(?=[^\\s])`, 'g');
const BEFORE_CJK_PUNCT = new RegExp(`([^\\s])[ \\t\\u3000]+(${STRICT_CJK_PUNCT_CLASS})`, 'g');
const AFTER_SHARED_BEFORE_CJK = new RegExp(`(${SHARED_PUNCT_CLASS})[ \\t\\u3000]+(?=[${CJK_OR_STRICT_CLASS}])`, 'g');
const CJK_BEFORE_SHARED = new RegExp(`([${CJK_OR_STRICT_CLASS}])[ \\t\\u3000]+(${SHARED_PUNCT_CLASS})`, 'g');
const CJK_SHARED_PAIR = new RegExp(`([${CJK_OR_STRICT_CLASS}]${SHARED_PUNCT_CLASS})[ \\t\\u3000]+(${SHARED_PUNCT_CLASS})`, 'g');

function isCjk(ch) {
  return Boolean(ch) && CJK.test(ch);
}

function isAsciiWord(ch) {
  return Boolean(ch) && ASCII_WORD.test(ch);
}

function splitFrontmatter(text) {
  let normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  let bom = '';
  if (normalized.startsWith('\uFEFF')) {
    bom = '\uFEFF';
    normalized = normalized.slice(1);
  }
  const lines = normalized.split('\n');
  if (lines.length < 2 || !/^---[ \t]*$/.test(lines[0])) {
    return { yaml: '', body: bom + normalized, hasYaml: false, bom, closeDelim: '---' };
  }
  let endLine = -1;
  let closeDelim = '---';
  for (let i = 1; i < lines.length; i += 1) {
    const closeMatch = lines[i].match(/^(---|\.\.\.)[ \t]*$/);
    if (closeMatch) {
      endLine = i;
      closeDelim = closeMatch[1];
      break;
    }
  }
  if (endLine === -1) {
    return { yaml: '', body: bom + normalized, hasYaml: false, bom, closeDelim: '---' };
  }
  const yaml = lines.slice(1, endLine).join('\n');
  const rest = lines.slice(endLine + 1);
  const body = rest.join('\n');
  return {
    yaml,
    body,
    hasYaml: true,
    leadingBlankAfterYaml: rest.length > 0 && rest[0] === '',
    closeDelim,
    bom,
  };
}

function joinFrontmatter(yaml, body, leadingBlankAfterYaml = false, hasYaml, closeDelim = '---', bom = '') {
  const present = hasYaml !== undefined ? Boolean(hasYaml) : Boolean(yaml);
  if (!present) return bom + body;
  const sep = leadingBlankAfterYaml && !body.startsWith('\n') ? '\n' : '';
  const inner = yaml ? `${yaml}\n` : '';
  return `${bom}---\n${inner}${closeDelim}\n${sep}${body}`;
}

function removeCjkSpaces(text, opts = {}) {
  let out = String(text ?? '');
  if (opts.cjkPunctuationSpace !== false) {
    out = out
      .replace(AFTER_CJK_PUNCT, '$1')
      .replace(BEFORE_CJK_PUNCT, '$1$2')
      .replace(AFTER_SHARED_BEFORE_CJK, '$1')
      .replace(CJK_BEFORE_SHARED, '$1$2')
      .replace(CJK_SHARED_PAIR, '$1$2');
  }
  // Opt-in: a space between two CJK characters is often deliberate (a caesura,
  // a signature, Korean word spacing), so it stays unless asked otherwise.
  if (opts.cjkInnerSpace === true) {
    out = out.replace(CJK_SPACE_PAIR, '$1');
  }
  return out;
}

function normalizeCjk(text, preserveLead = true, opts = {}) {
  const source = String(text ?? '');
  const lead = preserveLead ? source.match(/^[ \t]*/)[0] : '';
  let body = source.slice(lead.length);
  body = removeCjkSpaces(body, opts);
  let out = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const prev = out[out.length - 1];
    if (
      opts.cjkSpacing !== false &&
      prev &&
      prev !== ' ' &&
      ch !== ' ' &&
      ((isCjk(prev) && isAsciiWord(ch)) || (isAsciiWord(prev) && isCjk(ch)))
    ) {
      out += ' ';
    }
    out += ch;
  }
  return lead + out.replace(/[ \t]{2,}/g, ' ');
}

function findCodeSpanEnd(line, start, tickCount) {
  let i = start;
  while (i < line.length) {
    if (line[i] === '`') {
      let run = 1;
      while (line[i + run] === '`') run += 1;
      if (run === tickCount) return i + run;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

function findInlineMathEnd(line, start) {
  if (start >= line.length || /[ \t]/.test(line[start])) return -1;
  for (let i = start; i < line.length; i += 1) {
    if (line[i] !== '$' || isEscapedAt(line, i)) continue;
    if (i === start) continue;
    if (/[ \t]/.test(line[i - 1])) continue;
    if (line[i + 1] === '$' || /\d/.test(line[i + 1] || '')) continue;
    return i + 1;
  }
  return -1;
}

function matchLinkOrRef(line, start) {
  let i = start;
  if (line[i] === '!') i += 1;
  if (line[i] !== '[') return -1;
  let depth = 1;
  let j = i + 1;
  while (j < line.length && depth > 0) {
    if (line[j] === '\\') {
      j += 2;
      continue;
    }
    if (line[j] === '[') depth += 1;
    else if (line[j] === ']') depth -= 1;
    j += 1;
  }
  if (depth !== 0) return -1;
  if (line[j] === '(') {
    let pDepth = 1;
    let k = j + 1;
    while (k < line.length && pDepth > 0) {
      if (line[k] === '\\') {
        k += 2;
        continue;
      }
      if (line[k] === '(') pDepth += 1;
      else if (line[k] === ')') pDepth -= 1;
      k += 1;
    }
    return pDepth === 0 ? k : -1;
  }
  if (line[j] === '[') {
    const closeRef = line.indexOf(']', j + 1);
    if (closeRef !== -1) return closeRef + 1;
  }
  return -1;
}

const URL_AT_START = /^(?:(?:https?|obsidian):\/\/|mailto:)[^\s<>[\]"'`，。！？；：、（）【】《》「」『』“”‘’]+/;
const PATH_AT_START = /^(?:\.{1,2}\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+/;
const TAG_AT_START = /^#[^\s#.,!?;:'"()[\]{}<>，。！？；：、（）【】《》「」『』“”‘’]+/;
const HTML_TAG_AT_START = /^<(?:\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>\n]*)?\/?|[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]+|[^\s<>@]+@[^\s<>@]+)>/;
const FOOTNOTE_REF_AT_START = /^\[\^[^\]\s]+\]/;

function splitOutsideCodeAndLinks(line) {
  const src = String(line ?? '');
  const parts = [];
  let plainStart = 0;
  let i = 0;

  const flushPlain = (end) => {
    if (end > plainStart) {
      parts.push({ text: src.slice(plainStart, end), protected: false, kind: 'text' });
    }
  };
  const pushProtected = (end, kind, textOverride) => {
    flushPlain(i);
    parts.push({ text: textOverride ?? src.slice(i, end), protected: true, kind });
    i = end;
    plainStart = end;
  };

  while (i < src.length) {
    const ch = src[i];

    // Multi-backtick inline code spans.
    if (ch === '`') {
      let run = 1;
      while (src[i + run] === '`') run += 1;
      const end = findCodeSpanEnd(src, i + run, run);
      if (end !== -1) {
        pushProtected(end, 'code');
        continue;
      }
      i += run;
      continue;
    }

    // HTML comments and tags / autolinks.
    if (ch === '<') {
      if (src.startsWith('<!--', i)) {
        const close = src.indexOf('-->', i + 4);
        if (close !== -1) {
          pushProtected(close + 3, 'comment');
          continue;
        }
      }
      const htmlMatch = HTML_TAG_AT_START.exec(src.slice(i));
      if (htmlMatch) {
        pushProtected(i + htmlMatch[0].length, 'html');
        continue;
      }
    }

    // Obsidian %%...%% inline comments.
    if (ch === '%' && src[i + 1] === '%') {
      const close = src.indexOf('%%', i + 2);
      if (close !== -1) {
        pushProtected(close + 2, 'comment');
        continue;
      }
    }

    // Inline and single-line display math.
    if (ch === '$' && !isEscapedAt(src, i)) {
      if (src[i + 1] === '$') {
        const close = findUnescapedDoubleDollar(src, i + 2);
        if (close !== -1) {
          pushProtected(close + 2, 'math');
          continue;
        }
      } else {
        const end = findInlineMathEnd(src, i + 1);
        if (end !== -1) {
          pushProtected(end, 'math');
          continue;
        }
      }
    }

    // Wikilinks and embeds.
    if (src.startsWith('![[', i) || src.startsWith('[[', i)) {
      const offset = src[i] === '!' ? 3 : 2;
      const close = src.indexOf(']]', i + offset);
      if (close !== -1) {
        pushProtected(close + 2, 'link');
        continue;
      }
    }

    // Footnote references (protect [^注1] from CJK spacing).
    if (ch === '[' && src[i + 1] === '^') {
      const fnMatch = FOOTNOTE_REF_AT_START.exec(src.slice(i));
      if (fnMatch) {
        pushProtected(i + fnMatch[0].length, 'footnote');
        continue;
      }
    }

    // Markdown inline links, images, and reference links.
    if (ch === '[' || (ch === '!' && src[i + 1] === '[')) {
      const end = matchLinkOrRef(src, i);
      if (end !== -1) {
        pushProtected(end, 'link');
        continue;
      }
    }

    // Trailing Obsidian block ID (" ^my-block-id").
    if (ch === ' ' || ch === '\t') {
      const rest = src.slice(i);
      if (/^[ \t]+\^[A-Za-z0-9-]+$/.test(rest)) {
        pushProtected(src.length, 'blockid', ` ${rest.trim()}`);
        continue;
      }
    }

    // Obsidian tags (#2026年, #笔记Obsidian, #_private_).
    if (ch === '#' && (i === 0 || /[ \t]/.test(src[i - 1]))) {
      const tagMatch = TAG_AT_START.exec(src.slice(i));
      if (tagMatch) {
        pushProtected(i + tagMatch[0].length, 'tag');
        continue;
      }
    }

    // Bare URLs.
    if (ch === 'h' || ch === 'o' || ch === 'm') {
      const urlMatch = URL_AT_START.exec(src.slice(i));
      if (urlMatch) {
        pushProtected(i + urlMatch[0].length, 'url');
        continue;
      }
    }

    // Relative / POSIX file paths (e.g. src/_internal_/a.js).
    if (
      (i === 0 || /[\s([{"'“‘（【《「『]/.test(src[i - 1])) &&
      /[A-Za-z0-9._]/.test(ch)
    ) {
      const pathMatch = PATH_AT_START.exec(src.slice(i));
      if (pathMatch) {
        pushProtected(i + pathMatch[0].length, 'path');
        continue;
      }
    }

    i += 1;
  }

  flushPlain(src.length);
  return parts;
}

// Markers that open a line (quote, list item, task box, heading, footnote def) are
// structure, not prose. The spacing rules must not reach them: "## 「标题」" would
// lose the space after its hashes and stop being a heading.
const BLOCK_PREFIX =
  /^[ \t]*(?:(?:\[\^[^\]\s]+\]:[ \t]+)|(?:(?:>[ \t]*|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\][ \t]+)?)+)?(?:#{1,6}[ \t]+)?)/;

function isReferenceLinkDefinition(line) {
  return /^[ \t]{0,3}\[[^\]^][^\]]*\]:[ \t]+\S/.test(String(line ?? ''));
}

function normalizeInlineLine(line, opts = {}) {
  // Keep inline code, wikilinks, markdown links, math, comments, tags, and block IDs untouched.
  const source = String(line ?? '');
  if (isThematicBreak(source) || isReferenceLinkDefinition(source)) return source;
  const prefix = source.match(BLOCK_PREFIX)[0];
  const indent = prefix.match(/^[ \t]*/)[0];
  // Indentation stays as written; runs of spaces inside the markers collapse,
  // as they always did ("##   x" -> "## x").
  const marker = prefix.slice(indent.length).replace(/[ \t]{2,}/g, ' ');
  const parts = splitOutsideCodeAndLinks(source.slice(prefix.length));
  const out = parts
    .map((part, idx) => {
      if (part.protected) return part.text;
      let segment = part.text;
      let leadingSpace = segment.match(/^[ \t]*/)[0];
      const body = segment.slice(leadingSpace.length);
      if (
        opts.cjkPunctuationSpace !== false &&
        idx > 0 &&
        parts[idx - 1].kind === 'tag' &&
        leadingSpace &&
        body &&
        STRICT_CJK_PUNCT_CHAR.test(body[0])
      ) {
        leadingSpace = '';
      }
      segment = leadingSpace + normalizeCjk(body, false, opts);
      if (opts.ellipsis !== false) {
        segment = segment.replace(/\.{3,}/g, '…');
        segment = segment.replace(/。{2,}/g, '。');
        segment = segment.replace(/，{2,}/g, '，');
      }
      if (opts.strongStyle !== false) {
        segment = segment.replace(
          /(^|[^\p{L}\p{N}_*\\])__([^\s_\\](?:(?:[^_\n]|_(?!_))*?[^\s_\\])?)__(?![\p{L}\p{N}_*])/gu,
          '$1**$2**',
        );
      }
      if (opts.emphasisStyle !== false) {
        segment = segment.replace(
          /(^|[^\p{L}\p{N}_*\\])_([^\s_\\](?:[^_\n]*?[^\s_\\])?)_(?![\p{L}\p{N}_*])/gu,
          '$1*$2*',
        );
      }
      return segment;
    })
    .join('');
  return indent + marker + out;
}

function collapseBlankLines(lines, maxBlank = 1) {
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  let blanks = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (protectedKinds[i] !== null) {
      blanks = 0;
      out.push(line);
      continue;
    }
    if (line.trim() === '') {
      blanks += 1;
      if (blanks <= maxBlank) out.push('');
    } else {
      blanks = 0;
      out.push(line);
    }
  }
  while (out.length && out[0].trim() === '') out.shift();
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out;
}

function ensureHeadingBlankLines(lines) {
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (protectedKinds[i] !== null || !/^#{1,6}\s/.test(line)) {
      out.push(line);
      continue;
    }
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(line);
    while (i + 1 < lines.length && protectedKinds[i + 1] === null && lines[i + 1].trim() === '') i += 1;
    if (i + 1 < lines.length) out.push('');
  }
  return out;
}

function capitalizeHeadingLines(lines, opts = {}) {
  if (opts.capitalizeHeadings === false) return lines;
  const smallWords = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'so', 'yet',
    'at', 'by', 'in', 'of', 'on', 'to', 'up', 'as', 'is', 'if', 'it',
    'with', 'without', 'into', 'onto', 'per', 'from', 'via',
  ]);
  const keepWords = new Map([
    ['macos', 'macOS'], ['ios', 'iOS'], ['iphone', 'iPhone'], ['ipad', 'iPad'],
    ['javascript', 'JavaScript'], ['typescript', 'TypeScript'], ['applescript', 'AppleScript'],
  ]);
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (protectedKinds[i] !== null) {
      out.push(line);
      continue;
    }
    const match = /^(#{1,6}\s+)(.*)$/.exec(line);
    if (!match || /\[\[|`|\]\(/.test(match[2])) {
      out.push(line);
      continue;
    }
    const parts = splitOutsideCodeAndLinks(match[2]);
    const wordTotal = parts.reduce((acc, part) => {
      if (part.protected) return acc + (part.text.trim() ? 1 : 0);
      return acc + part.text.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;
    }, 0);
    let index = 0;
    const rebuilt = parts
      .map((part) => {
        if (part.protected) {
          if (part.text.trim()) index += 1;
          return part.text;
        }
        return part.text
          .split(/(\s+)/)
          .map((word) => {
            if (!/[A-Za-z]/.test(word)) return word;
            index += 1;
            const first = index === 1;
            const last = index === wordTotal;
            return word.replace(/[A-Za-z][A-Za-z'’]*/g, (token) => {
              const lower = token.toLowerCase();
              if (keepWords.has(lower)) return keepWords.get(lower);
              if (!first && !last && smallWords.has(lower)) return lower;
              if (token.length > 1 && /[A-Z]/.test(token.slice(1))) return token;
              return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
            });
          })
          .join('');
      })
      .join('');
    out.push(match[1] + rebuilt);
  }
  return out;
}

function stripHeadingIndent(lines) {
  const protectedKinds = computeProtectedLines(lines);
  return lines.map((line, i) => {
    if (protectedKinds[i] !== null) return line;
    return line.replace(/^ {1,3}(?=#{1,6}[ \t])/, '');
  });
}

function removeBlankLinesBetweenListItems(lines) {
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (protectedKinds[i] !== null || line.trim() !== '') {
      out.push(line);
      continue;
    }
    const prev = out[out.length - 1] ?? '';
    let nextIndex = i + 1;
    while (nextIndex < lines.length && protectedKinds[nextIndex] === null && lines[nextIndex].trim() === '') {
      nextIndex += 1;
    }
    if (nextIndex >= lines.length || protectedKinds[nextIndex] !== null) {
      out.push(line);
      continue;
    }
    const next = lines[nextIndex] ?? '';
    const previousItem = !isThematicBreak(prev) && /^(\s*)([-*+]|\d+\.)\s+/.exec(prev);
    const nextItem = !isThematicBreak(next) && /^(\s*)([-*+]|\d+\.)\s+/.exec(next);
    const sameKind =
      previousItem &&
      nextItem &&
      /^\d+\.$/.test(previousItem[2]) === /^\d+\.$/.test(nextItem[2]);
    if (sameKind && previousItem[1].length === nextItem[1].length) {
      continue;
    }
    out.push(line);
  }
  return out;
}

// A star that could close emphasis: it follows a non-space character and is
// not escaped or inside code, a wikilink or a link destination.
function hasClosingStar(text) {
  const masked = String(text ?? '')
    .replace(/\\[\s\S]/g, (pair) => (pair === '\\*' ? '\\#' : pair))
    .replace(/(`+)[\s\S]*?\1|\[\[[^\]]*\]\]|\]\([^)]*\)/g, (span) => span.replace(/\*/g, '#'));
  return /[^\s*]\*/.test(masked);
}

// The lines after `index` that still belong to its paragraph.
function paragraphAfter(lines, index) {
  const out = [];
  for (let i = index + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (
      line.trim() === '' ||
      nextFenceState(null, line) !== null ||
      isThematicBreak(line) ||
      /^\s{0,3}(#{1,6}(\s|$)|>|\[\^[^\]]+\]:)/.test(line) ||
      /^\s*([-*+]|\d+\.)\s/.test(line)
    ) {
      break;
    }
    out.push(line);
  }
  return out;
}

function repairMissingListSpace(lines, index) {
  const line = lines[index];
  const match = /^(\s*)([-*+]|\d+\.)([^\s\d].*)$/.exec(line);
  if (!match) return line;
  const [, indent, marker, rest] = match;
  // Preserve double markers (--flag, **bold**, ++var, 1..5), decimals (-.5),
  // single ASCII tokens/flags (-a, -x, +Inf, 1.md), and *italic* spans.
  if (marker === '-' && /^[-.=>]/.test(rest)) return line;
  if (marker === '+' && /^[+.=>]/.test(rest)) return line;
  if (marker.endsWith('.') && rest.startsWith('.')) return line;
  if ((marker === '-' || marker === '+' || marker.endsWith('.')) && !CJK.test(rest) && !/\s/.test(rest)) {
    return line;
  }
  if (
    marker === '*' &&
    (rest.startsWith('*') || hasClosingStar([rest, ...paragraphAfter(lines, index)].join('\n')))
  ) {
    return line;
  }
  return `${indent}${marker} ${rest}`;
}

function normalizeListMarkers(lines, opts = {}) {
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (protectedKinds[index] !== null || isThematicBreak(line)) {
      out.push(line);
      continue;
    }
    // Drop an empty bullet marker.
    if (/^\s*([-*+]|\d+\.)[ \t]*$/.test(line)) continue;
    let next = repairMissingListSpace(lines, index);
    // One space after a list marker, while leaving -1, 1.5, --, **, and *italic* intact.
    next = next.replace(/^(\s*)([-*+]|\d+\.)[ \t]+/, '$1$2 ');
    if (opts.listStyleDash !== false) {
      next = next.replace(/^(\s*)[*+][ \t]+/, '$1- ');
    }
    out.push(next);
  }
  return opts.removeBlankBetweenListItems === false
    ? out
    : removeBlankLinesBetweenListItems(out);
}

function collectRanges(lines, isStart, isPart, options = {}) {
  const protectedKinds = computeProtectedLines(lines);
  const allowQuotedProtected = Boolean(options.allowQuotedProtected);
  const isBlocked = (idx) => {
    const kind = protectedKinds[idx];
    if (kind === null) return false;
    if (allowQuotedProtected && isBlockquoteLine(lines[idx])) return false;
    return true;
  };
  const ranges = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isBlocked(i) || !isStart(lines[i])) continue;
    let end = i;
    while (end + 1 < lines.length && !isBlocked(end + 1) && isPart(lines[end + 1])) {
      end += 1;
    }
    ranges.push([i, end]);
    i = end;
  }
  return ranges;
}

function collectFenceRanges(lines) {
  const ranges = [];
  let fence = null;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const nextFence = nextFenceState(fence, lines[i]);
    if (fence === null && nextFence !== null && (nextFence.quoteDepth ?? 0) === 0) {
      start = i;
    } else if (fence !== null && nextFence === null && start !== -1) {
      ranges.push([start, i]);
      start = -1;
    }
    fence = nextFence;
  }
  return ranges;
}

function addBlankAroundRanges(lines, ranges) {
  if (ranges.length === 0) return lines;
  const marks = new Set();
  for (const [start, end] of ranges) {
    if (start > 0 && lines[start - 1].trim() !== '') marks.add(start);
    if (end + 1 < lines.length && lines[end + 1].trim() !== '') marks.add(end + 1);
  }
  if (marks.size === 0) return lines;
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (marks.has(i)) out.push('');
    out.push(lines[i]);
  }
  return out;
}

function ensureBlankAroundBlocks(lines, opts = {}) {
  let out = lines;
  if (opts.blankAroundBlockquotes !== false) {
    out = addBlankAroundRanges(
      out,
      collectRanges(out, isBlockquoteLine, isBlockquoteLine, { allowQuotedProtected: true }),
    );
  }
  if (opts.blankAroundTables !== false) {
    out = addBlankAroundRanges(out, collectRanges(out, isTableStartLine, isTableStartLine));
  }
  if (opts.blankAroundCodeFences !== false) {
    out = addBlankAroundRanges(out, collectFenceRanges(out));
  }
  return out;
}

function isContinuationLine(line) {
  const s = String(line ?? '');
  if (s.trim() === '') return false;
  if (nextFenceState(null, s) !== null || nextMathState(null, s) !== null) return false;
  if (isThematicBreak(s) || isTableLine(s)) return false;
  if (/^\s{0,3}(?:#{1,6}(?:\s|$)|\[\^[^\]\s]+\]:)/.test(s)) return false;
  if (/^\s*(?:[-*+]|\d+\.)\s+/.test(s)) return false;
  return true;
}

function formatBody(body, opts = {}) {
  const text = String(body ?? '').replace(/\r\n?/g, '\n');
  let lines = text.split('\n');
  const protectedKinds = computeProtectedLines(lines);

  for (let i = 0; i < lines.length; i += 1) {
    if (protectedKinds[i] !== null) continue;
    let line = lines[i];
    const hasHardBreak =
      /[ ]{2,}$/.test(line) &&
      line.trim() !== '' &&
      !/^\s{0,3}#{1,6}(?:\s|$)/.test(line) &&
      !isThematicBreak(line) &&
      !isTableLine(line) &&
      i + 1 < lines.length &&
      protectedKinds[i + 1] === null &&
      isContinuationLine(lines[i + 1]);
    if (opts.trailingSpaces !== false) {
      line = line.replace(/[ \t]+$/g, '');
    }
    line = normalizeInlineLine(line, opts);
    if (hasHardBreak) {
      line = `${line.replace(/[ \t]+$/g, '')}  `;
    }
    lines[i] = line;
  }

  if (opts.headingsStartLine !== false) {
    lines = stripHeadingIndent(lines);
  }
  if (opts.capitalizeHeadings === true) {
    lines = capitalizeHeadingLines(lines, opts);
  }
  if (opts.listMarkers !== false) {
    lines = normalizeListMarkers(lines, opts);
  }
  if (opts.headingBlankLines !== false) {
    lines = ensureHeadingBlankLines(lines);
  }
  lines = ensureBlankAroundBlocks(lines, opts);
  if (opts.collapseBlankLines !== false) {
    lines = collapseBlankLines(lines, opts.maxBlankLines ?? 1);
  }

  let out = lines.join('\n');
  out = out.replace(/\n+$/g, '\n');
  if (!out.endsWith('\n')) out += '\n';
  return out;
}

function visualWidth(text) {
  let width = 0;
  for (const ch of String(text ?? '')) {
    width += FULLWIDTH_CHAR.test(ch) ? 2 : 1;
  }
  return width;
}

function parseTableRow(line) {
  let source = String(line ?? '').trim();
  if (source.startsWith('|')) source = source.slice(1);
  if (source.endsWith('|') && !isEscapedAt(source, source.length - 1)) source = source.slice(0, -1);
  const cells = [];
  let current = '';
  let openTicks = 0;
  let bracketDepth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\' && (openTicks === 0 || source[i + 1] === '|') && i + 1 < source.length) {
      current += ch + source[i + 1];
      i += 1;
    } else if (ch === '`') {
      let run = 1;
      while (source[i + run] === '`') run += 1;
      if (openTicks === 0) openTicks = run;
      else if (run === openTicks) openTicks = 0;
      current += source.slice(i, i + run);
      i += run - 1;
    } else if (openTicks === 0 && ch === '[' && source[i + 1] === '[') {
      bracketDepth += 1;
      current += '[[';
      i += 1;
    } else if (openTicks === 0 && ch === ']' && source[i + 1] === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      current += ']]';
      i += 1;
    } else if (ch === '|' && openTicks === 0 && bracketDepth === 0) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

function alignmentOf(separatorCell) {
  const cell = String(separatorCell ?? '').trim();
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

function isTableLine(line) {
  return /^\s*\|/.test(line) && line.includes('|');
}

function formatTableBlock(block, opts = {}) {
  if (block.length < 2) return block;
  const indent = (String(block[0] ?? '').match(/^[ \t]*/) || [''])[0];
  const rows = block.map(parseTableRow);
  const separator = rows[1] || [];
  const isSeparator = separator.length > 0 && separator.every((cell) => /^:?-{1,}:?$/.test(cell));
  if (!isSeparator) return block;

  const columnCount = Math.max(...rows.map((cells) => cells.length));
  const separatorCells = rows[1] || [];
  const maxWidth = Number(opts.maxTableWidth) > 0 ? Number(opts.maxTableWidth) : 40;
  const shapes = Array.from({ length: columnCount }, (_, i) => {
    const cell = String(separatorCells[i] ?? '').trim();
    return {
      left: cell.startsWith(':'),
      right: cell.length > 1 && cell.endsWith(':'),
    };
  });
  const widths = Array.from({ length: columnCount }, (_, i) => 3 + (shapes[i].left ? 1 : 0) + (shapes[i].right ? 1 : 0));
  for (const cells of rows) {
    for (let i = 0; i < columnCount; i += 1) {
      widths[i] = Math.max(widths[i], visualWidth(cells[i] ?? ''));
    }
  }
  for (let i = 0; i < columnCount; i += 1) {
    const minimum = 3 + (shapes[i].left ? 1 : 0) + (shapes[i].right ? 1 : 0);
    widths[i] = widths[i] > maxWidth ? minimum : widths[i];
  }

  return rows.map((cells, rowIndex) => {
    const rendered = Array.from({ length: columnCount }, (_, i) => {
      const raw = String(cells[i] ?? '').trim();
      const width = widths[i];
      if (rowIndex === 1) {
        const { left, right } = shapes[i];
        const dashCount = Math.max(3, width - (left ? 1 : 0) - (right ? 1 : 0));
        return `${left ? ':' : ''}${'-'.repeat(dashCount)}${right ? ':' : ''}`;
      }
      const pad = Math.max(0, width - visualWidth(raw));
      const align = alignmentOf(rows[1]?.[i] ?? '');
      if (align === 'right') return `${' '.repeat(pad)}${raw}`;
      if (align === 'center') {
        const leftPad = Math.floor(pad / 2);
        return `${' '.repeat(leftPad)}${raw}${' '.repeat(pad - leftPad)}`;
      }
      return `${raw}${' '.repeat(pad)}`;
    });
    return `${indent}| ${rendered.join(' | ')} |`;
  });
}

function formatTables(body, opts = {}) {
  const lines = String(body ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (protectedKinds[i] === null && isTableLine(lines[i])) {
      const block = [];
      while (i < lines.length && protectedKinds[i] === null && isTableLine(lines[i])) {
        block.push(lines[i]);
        i += 1;
      }
      out.push(...formatTableBlock(block, opts));
      continue;
    }
    out.push(lines[i]);
    i += 1;
  }
  return out.join('\n');
}

function extractFootnoteDefinitions(body) {
  const lines = String(body ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  const definitions = [];
  const kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (protectedKinds[i] === null) {
      const match = line.match(/^\[\^([^\]\s]+)\]:\s*(.*)$/);
      if (match) {
        let text = match[2];
        let j = i + 1;
        while (j < lines.length) {
          if (/^(?: {2,}|\t)/.test(lines[j])) {
            text += `\n${lines[j]}`;
            j += 1;
          } else if (lines[j].trim() === '') {
            let k = j + 1;
            while (k < lines.length && lines[k].trim() === '') k += 1;
            if (k < lines.length && /^(?: {2,}|\t)/.test(lines[k])) {
              while (j < k) {
                text += `\n${lines[j]}`;
                j += 1;
              }
            } else {
              break;
            }
          } else {
            break;
          }
        }
        definitions.push({ id: match[1], text });
        // Avoid leaving a duplicate blank line when a mid-note definition is extracted.
        if (
          kept.length > 0 &&
          kept[kept.length - 1].trim() === '' &&
          j < lines.length &&
          lines[j].trim() === ''
        ) {
          j += 1;
        }
        i = j - 1;
        continue;
      }
    }
    kept.push(line);
  }
  return { body: kept.join('\n'), definitions };
}

function collectFootnoteRefs(text) {
  const lines = String(text ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  const order = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    if (protectedKinds[i] !== null) continue;
    for (const part of splitOutsideCodeAndLinks(lines[i])) {
      if (part.kind === 'code' || part.kind === 'math' || part.kind === 'comment') continue;
      if (part.kind === 'footnote') {
        const id = part.text.slice(2, -1);
        if (!seen.has(id)) {
          seen.add(id);
          order.push(id);
        }
        continue;
      }
      if (!part.protected) {
        for (const m of part.text.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
          if (!seen.has(m[1])) {
            seen.add(m[1]);
            order.push(m[1]);
          }
        }
      }
    }
  }
  return order;
}

function replaceFootnoteRefs(text, mapping) {
  const lines = String(text ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  return lines
    .map((line, i) => {
      if (protectedKinds[i] !== null) return line;
      return splitOutsideCodeAndLinks(line)
        .map((part) => {
          if (part.kind === 'code' || part.kind === 'math' || part.kind === 'comment') return part.text;
          if (part.kind === 'footnote') {
            const id = part.text.slice(2, -1);
            return mapping.has(id) ? `[^${mapping.get(id)}]` : part.text;
          }
          if (part.protected) return part.text;
          return part.text.replace(/\[\^([^\]\s]+)\]/g, (match, id) => {
            return mapping.has(id) ? `[^${mapping.get(id)}]` : match;
          });
        })
        .join('');
    })
    .join('\n');
}

function formatFootnotes(body, opts = {}) {
  const extracted = extractFootnoteDefinitions(body);
  if (extracted.definitions.length === 0) return String(body ?? '');

  const order = collectFootnoteRefs(extracted.body);
  const defById = new Map();
  for (const def of extracted.definitions) {
    if (!defById.has(def.id)) defById.set(def.id, []);
    defById.get(def.id).push(def.text);
  }
  // Discover footnote references nested inside referenced footnote definitions.
  for (let i = 0; i < order.length; i += 1) {
    const texts = defById.get(order[i]) || [];
    for (const defText of texts) {
      for (const nestedId of collectFootnoteRefs(defText)) {
        if (!order.includes(nestedId)) order.push(nestedId);
      }
    }
  }

  const referencedSet = new Set(order);
  // Reserve IDs of unreferenced orphan definitions so newly assigned numbers never collide.
  const reserved = new Set();
  for (const def of extracted.definitions) {
    if (!referencedSet.has(def.id)) reserved.add(def.id);
  }

  const mapping = new Map();
  if (opts.renumberFootnotes !== false) {
    let next = 1;
    for (const id of order) {
      while (reserved.has(String(next))) next += 1;
      if (!mapping.has(id)) {
        mapping.set(id, String(next));
        reserved.add(String(next));
      }
      next += 1;
    }
  }

  let text = extracted.body;
  if (mapping.size > 0) text = replaceFootnoteRefs(text, mapping);

  const rendered = extracted.definitions
    .map((definition, index) => {
      const id = mapping.get(definition.id) ?? definition.id;
      const defBody = mapping.size > 0 ? replaceFootnoteRefs(definition.text, mapping) : definition.text;
      const numeric = /^\d+$/.test(id) ? Number(id) : Number.POSITIVE_INFINITY;
      return { text: `[^${id}]: ${defBody}`.trimEnd(), numeric, index };
    })
    .sort((a, b) => (a.numeric - b.numeric) || (a.index - b.index))
    .map((item) => item.text);

  text = text.replace(/\n+$/g, '');
  return `${text}\n\n${rendered.join('\n')}\n`;
}

function firstH1(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  for (let i = 0; i < lines.length; i += 1) {
    if (protectedKinds[i] !== null) continue;
    const match = lines[i].match(/^ {0,3}# +(.+?)\s*#*\s*$/);
    if (match) return match[1];
  }
  return undefined;
}

function cleanPastedPunctuation(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  return lines
    .map((line, i) => {
      if (protectedKinds[i] !== null) return line;
      return splitOutsideCodeAndLinks(line)
        .map((part) => {
          if (part.protected) return part.text;
          return part.text
            .replace(/\.{3,}(?![A-Za-z_$])/g, '…')
            .replace(/。{2,}/g, '。')
            .replace(/，{2,}/g, '，');
        })
        .join('');
    })
    .join('\n');
}

function shiftHeadingLine(line, delta) {
  const match = String(line).match(/^(#{1,6})(\s+)(.*)$/);
  if (!match) return line;
  const level = Math.min(6, Math.max(1, match[1].length + delta));
  return `${'#'.repeat(level)}${match[2]}${match[3]}`;
}

function nextListMarker(marker) {
  const match = String(marker).match(/^(\d+)\.$/);
  if (match) return `${Number(match[1]) + 1}.`;
  return marker;
}

function formatDocument(text, opts = {}, yamlFormatter) {
  const { yaml, body, hasYaml, leadingBlankAfterYaml, closeDelim, bom } = splitFrontmatter(text);
  let nextYaml = yaml;
  if (hasYaml && typeof yamlFormatter === 'function') {
    try {
      const formatted = yamlFormatter(yaml, opts);
      nextYaml = formatted !== undefined && formatted !== null ? formatted : yaml;
    } catch {
      nextYaml = yaml;
    }
  }
  if (hasYaml && body.trim() === '') {
    return joinFrontmatter(nextYaml, '', false, true, closeDelim, bom);
  }
  let nextBody = formatBody(body, opts);
  if (opts.tables !== false) nextBody = formatTables(nextBody, opts);
  if (opts.footnotes !== false) nextBody = formatFootnotes(nextBody, opts);
  return joinFrontmatter(nextYaml, nextBody, leadingBlankAfterYaml, hasYaml, closeDelim, bom);
}

function isPipeSplitTarget(line, index) {
  let openTicks = 0;
  let bracketDepth = 0;
  for (let i = 0; i < index; i += 1) {
    const ch = line[i];
    if (ch === '\\' && (openTicks === 0 || line[i + 1] === '|')) {
      i += 1;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < index && line[i + run] === '`') run += 1;
      if (openTicks === 0) openTicks = run;
      else if (run === openTicks) openTicks = 0;
      i += run - 1;
      continue;
    }
    if (openTicks === 0 && ch === '[' && line[i + 1] === '[') {
      bracketDepth += 1;
      i += 1;
    } else if (openTicks === 0 && ch === ']' && line[i + 1] === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
    }
  }
  return openTicks === 0 && bracketDepth === 0;
}

function pipePositions(line) {
  const positions = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '|' && !isEscapedAt(line, i) && isPipeSplitTarget(line, i)) {
      positions.push(i);
    }
  }
  return positions;
}

function serializeTableRow(cells) {
  return `| ${(cells ?? []).map((cell) => String(cell ?? '').trim()).join(' | ')} |`;
}

function appendFootnoteDefinitions(body, definitions) {
  let out = String(body ?? '').replace(/\n+$/g, '\n');
  if (!out.endsWith('\n')) out += '\n';
  if (definitions.length === 0) return out;
  const rendered = definitions
    .map((definition) => `[^${definition.id}]: ${String(definition.text ?? '').trim()}`.trimEnd())
    .join('\n');
  return `${out}\n${rendered}\n`;
}

function mergeDuplicateFootnoteDefinitions(body) {
  const extracted = extractFootnoteDefinitions(body);
  const byId = new Map();
  const order = [];
  for (const definition of extracted.definitions) {
    if (!byId.has(definition.id)) {
      byId.set(definition.id, []);
      order.push(definition.id);
    }
    const texts = byId.get(definition.id);
    if (definition.text && !texts.includes(definition.text)) texts.push(definition.text);
  }
  return appendFootnoteDefinitions(
    extracted.body,
    order.map((id) => ({ id, text: byId.get(id).join(' / ') })),
  );
}

function fixLazyFootnoteDefinitions(body) {
  const lines = String(body ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  return lines
    .map((line, i) => {
      if (protectedKinds[i] !== null) return line;
      return line.replace(/^(\[\^[^\]\s]+\]):(\S)/, '$1: $2');
    })
    .join('\n');
}

function removeOrphanedFootnoteDefinitions(body) {
  const extracted = extractFootnoteDefinitions(body);
  const referenced = new Set(collectFootnoteRefs(extracted.body));
  return appendFootnoteDefinitions(
    extracted.body,
    extracted.definitions.filter((definition) => referenced.has(definition.id)),
  );
}

function applyFootnotePrefix(body, prefix) {
  const clean = String(prefix ?? '').trim().replace(/[^\w\u4e00-\u9fff-]/g, '');
  if (!clean) return String(body ?? '');
  const extracted = extractFootnoteDefinitions(body);
  const mapping = new Map();
  for (const definition of extracted.definitions) {
    mapping.set(definition.id, definition.id.startsWith(`${clean}-`) ? definition.id : `${clean}-${definition.id}`);
  }
  const refs = replaceFootnoteRefs(extracted.body, mapping);
  return appendFootnoteDefinitions(
    refs,
    extracted.definitions.map((definition) => ({
      id: mapping.get(definition.id),
      text: replaceFootnoteRefs(definition.text, mapping),
    })),
  );
}

function footnoteAfterPunctuation(body) {
  const lines = String(body ?? '').split('\n');
  const protectedKinds = computeProtectedLines(lines);
  return lines
    .map((line, i) => {
      if (protectedKinds[i] !== null) return line;
      const parts = splitOutsideCodeAndLinks(line);
      // Merge non-code/math/comment adjacent segments so punctuation next to [^id] is visible.
      let acc = '';
      let out = '';
      const flush = () => {
        if (!acc) return;
        out += acc.replace(
          /([^\s。！？；，、）】」》])\s*(\[\^[^\]\s]+\])([。！？；，、）】」》])/g,
          '$1$3$2',
        );
        acc = '';
      };
      for (const part of parts) {
        if (part.kind === 'code' || part.kind === 'math' || part.kind === 'comment') {
          flush();
          out += part.text;
        } else {
          acc += part.text;
        }
      }
      flush();
      return out;
    })
    .join('\n');
}

export {
  isEscapedAt,
  isThematicBreak,
  nextFenceState,
  nextMathState,
  computeProtectedLines,
  splitOutsideCodeAndLinks,
  splitFrontmatter,
  joinFrontmatter,
  normalizeCjk,
  isCjk,
  removeCjkSpaces,
  normalizeInlineLine,
  formatBody,
  ensureBlankAroundBlocks,
  formatTables,
  formatTableBlock,
  formatFootnotes,
  extractFootnoteDefinitions,
  collectFootnoteRefs,
  firstH1,
  cleanPastedPunctuation,
  formatDocument,
  shiftHeadingLine,
  nextListMarker,
  visualWidth,
  parseTableRow,
  alignmentOf,
  pipePositions,
  serializeTableRow,
  mergeDuplicateFootnoteDefinitions,
  fixLazyFootnoteDefinitions,
  removeOrphanedFootnoteDefinitions,
  applyFootnotePrefix,
  footnoteAfterPunctuation,
};
