import { isCjk, isEscapedAt, nextFenceState, nextMathState } from './engine.js';

export const PAIRS = { '(': ')', '[': ']', '{': '}', '《': '》', '（': '）', '「': '」', '『': '』', '“': '”', '‘': '’' };
export const CLOSERS = new Set(Object.values(PAIRS));
export const FULLWIDTH = { ',': '，', '.': '。', ':': '：', ';': '；', '?': '？', '!': '！', '(': '（', ')': '）' };
export const HALFWIDTH = { '。': '.', '！': '!', '？': '?', '；': ';', '，': ',', '：': ':', '》': '>' };

const MAX_REGEX_PATTERN_LEN = 120;
const UNSAFE_REGEX = /\([^)]*[+*][^)]*\)[+*{]|\([^)]*\{[^}]*\}[^)]*\)[+*{]|\\[1-9].*[+*{]/;

let cachedExceptionsSource = null;
let cachedExceptionsRules = [];

function splitExceptionEntries(raw) {
  const src = String(raw || '');
  const entries = [];
  let start = 0;
  let inRegex = false;
  let escaped = false;
  let inCharClass = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inRegex) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '[') {
        inCharClass = true;
      } else if (ch === ']') {
        inCharClass = false;
      } else if (ch === '/' && !inCharClass) {
        inRegex = false;
      } else if (ch === '\n') {
        inRegex = false;
        inCharClass = false;
        entries.push(src.slice(start, i));
        start = i + 1;
      }
      continue;
    }
    if (ch === '/' && src.slice(start, i).trim() === '') {
      inRegex = true;
      continue;
    }
    if (ch === ',' || ch === '\n') {
      entries.push(src.slice(start, i));
      start = i + 1;
    }
  }
  entries.push(src.slice(start));
  return entries;
}

function getExceptionRules(exceptions) {
  const source = String(exceptions || '');
  if (source === cachedExceptionsSource) return cachedExceptionsRules;
  const rules = [];
  for (const raw of splitExceptionEntries(source)) {
    const ex = raw.trim();
    if (!ex) continue;
    const rx = ex.match(/^\/(.+)\/([a-z]*)$/);
    if (rx) {
      const pattern = rx[1];
      if (pattern.length > MAX_REGEX_PATTERN_LEN || UNSAFE_REGEX.test(pattern)) continue;
      try {
        rules.push({ kind: 'regex', re: new RegExp(`(?:${pattern})$`, rx[2].replace(/[gy]/g, '')) });
      } catch {
        // ignore invalid user pattern
      }
    } else {
      rules.push({ kind: 'word', text: ex });
    }
  }
  cachedExceptionsSource = source;
  cachedExceptionsRules = rules;
  return rules;
}

// Typing-time digit<->letter spacing. Returns true when a space should be inserted before key.
export function needDigitLetterSpace(before, key, exceptions) {
  const prev = before.slice(-1);
  const pair = (/\d/.test(prev) && /[A-Za-z]/.test(key)) || (/[A-Za-z]/.test(prev) && /\d/.test(key));
  if (!pair) return false;
  const token = (before.match(/\S*$/) || [''])[0];
  // Protected regions: URLs, emails, tags, paths, templates, HTML, callouts, links, inline code/math.
  if (/[/@#:<>{}[\]`$=_\\.-]/.test(token)) return false;
  const word = ((before.match(/[A-Za-z0-9]+$/) || [''])[0]) + key;
  const sample = word.slice(-64);
  for (const rule of getExceptionRules(exceptions)) {
    if (rule.kind === 'regex') {
      if (rule.re.test(sample)) return false;
    } else if (rule.text.startsWith(word) || word.startsWith(rule.text)) {
      return false;
    }
  }
  return true;
}

function hasUnescapedDollar(text) {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '$' && !isEscapedAt(text, i)) return true;
  }
  return false;
}

function inInlineCodeOrMath(before, after = '') {
  const src = String(before || '');
  let openTicks = 0;
  let mathMode = 0;
  let mathStart = -1;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '`') {
      let run = 1;
      while (src[i + run] === '`') run += 1;
      if (openTicks === 0) openTicks = run;
      else if (run === openTicks) openTicks = 0;
      i += run - 1;
      continue;
    }
    if (openTicks > 0) continue;
    if (ch === '$' && !isEscapedAt(src, i)) {
      if (src[i + 1] === '$') {
        if (mathMode === 0) {
          mathMode = 2;
          mathStart = i;
        } else if (mathMode === 2) {
          mathMode = 0;
          mathStart = -1;
        }
        i += 1;
        continue;
      }
      if (mathMode === 0) {
        const nextCh = src[i + 1];
        if ((nextCh && !/[ \t]/.test(nextCh)) || (!nextCh && String(after || '').startsWith('$'))) {
          mathMode = 1;
          mathStart = i;
        }
      } else if (mathMode === 1) {
        const prevCh = src[i - 1];
        const nextCh = src[i + 1];
        if (prevCh && !/[ \t]/.test(prevCh) && !/\d/.test(nextCh || '')) {
          mathMode = 0;
          mathStart = -1;
        }
      }
    }
  }

  if (openTicks > 0 || mathMode === 2) return true;
  if (mathMode === 1) {
    if (hasUnescapedDollar(String(after || ''))) return true;
    const segment = src.slice(mathStart + 1);
    if (/^\d+(?:[.,]\d+)?\s/.test(segment)) return false;
    return true;
  }
  return false;
}

export function insideCode(previousLines, before, after = '') {
  if (inInlineCodeOrMath(before, after)) return true;
  let inYaml = false;
  let fence = null;
  let math = null;
  let idx = 0;
  for (const rawLine of previousLines) {
    const line = String(rawLine ?? '');
    if (idx === 0 && /^\uFEFF?---[ \t]*$/.test(line)) {
      inYaml = true;
    } else if (inYaml) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) inYaml = false;
    } else {
      if (!math) fence = nextFenceState(fence, line);
      if (!fence) math = nextMathState(math, line);
    }
    idx += 1;
  }
  return Boolean(inYaml || fence || math);
}

// Returns { deleteBefore, deleteAfter, insert, cursor } relative to the caret, or null.
export function computeTypingEdit(before, after, key) {
  const prev = before.slice(-1);
  let k = key;
  if (isCjk(prev) && FULLWIDTH[key]) k = FULLWIDTH[key];
  if (CLOSERS.has(k) && after.startsWith(k)) {
    return { deleteBefore: 0, deleteAfter: 1, insert: k, cursor: 1 };
  }
  if (PAIRS[k]) {
    return { deleteBefore: 0, deleteAfter: 0, insert: k + PAIRS[k], cursor: 1 };
  }
  if (k !== key) return { deleteBefore: 0, deleteAfter: 0, insert: k, cursor: 1 };
  if (key === '·' && prev === '·') return { deleteBefore: 1, deleteAfter: 0, insert: '``', cursor: 1 };
  if (key === '￥' && prev === '￥') return { deleteBefore: 1, deleteAfter: 0, insert: '$$', cursor: 1 };
  if (!before.trim() && (key === '》' || key === '、')) {
    return { deleteBefore: 0, deleteAfter: 0, insert: key === '》' ? '>' : '/', cursor: 1 };
  }
  if (HALFWIDTH[key] && prev === key) return { deleteBefore: 1, deleteAfter: 0, insert: HALFWIDTH[key], cursor: 1 };
  return null;
}
