/**
 * Translations. The game is written in English; other languages are dictionaries keyed by
 * the English text, applied when text reaches the screen (h(), toast(), the static HTML).
 * Saved data stays in English, so switching language changes old quests and log lines too.
 *
 * A dictionary entry is either an exact string or a pattern with {0}, {1}... placeholders
 * ("{0} attacks {1}." → "{0} attacca {1}."). What a placeholder matched is translated again,
 * so enemy and item names inside a sentence are translated by their own entries.
 */
import { IT } from './it';

export type Lang = 'en' | 'it';
export const LANGS: { id: Lang; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'it', name: 'Italiano' },
];

const DICTS: Record<Exclude<Lang, 'en'>, Record<string, string>> = { it: IT };

let lang: Lang = 'en';
let readLang: () => string | null = () => null;
let writeLang: (l: Lang) => void = () => {};

interface Pattern { re: RegExp; out: string; weight: number }
interface Compiled { exact: Map<string, string>; patterns: Pattern[]; cache: Map<string, string> }
const compiled: Partial<Record<Lang, Compiled>> = {};

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compile(dict: Record<string, string>): Compiled {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [en, out] of Object.entries(dict)) {
    if (!/\{\d\}/.test(en)) {
      exact.set(en, out);
      continue;
    }
    const parts = en.split(/(\{\d\})/);
    const order: number[] = [];
    let src = '^';
    for (const p of parts) {
      const m = /^\{(\d)\}$/.exec(p);
      if (m) {
        order.push(Number(m[1]));
        src += '([\\s\\S]+?)';
      } else src += escape(p);
    }
    src += '$';
    // Map capture order → placeholder numbers, so the translation can reorder them.
    const re = new RegExp(src);
    const outIdx = out.replace(/\{(\d)\}/g, (_, d) => `{#${order.indexOf(Number(d))}}`);
    patterns.push({ re, out: outIdx, weight: en.replace(/\{\d\}/g, '').length });
  }
  // The most specific (most literal text) patterns first.
  patterns.sort((a, b) => b.weight - a.weight);
  return { exact, patterns, cache: new Map() };
}

function dict(l: Lang): Compiled | null {
  if (l === 'en') return null;
  return (compiled[l] ??= compile(DICTS[l]));
}

const HAS_LETTERS = /[A-Za-z]/;
/** Leading emoji, symbols and spaces, and trailing spaces, kept as they are. */
const EDGES = /^([^A-Za-z0-9"'(+\-[]*)([\s\S]*?)(\s*)$/;

/** Patterns with less literal text than this ("{0} ({1})") are tried only after the other fallbacks. */
const WEAK = 4;

function lookup(d: Compiled, s: string, depth: number, weak = false): string | null {
  if (!weak) {
    const hit = d.exact.get(s);
    if (hit !== undefined) return hit;
  }
  if (depth > 6) return null;
  for (const p of d.patterns) {
    if ((p.weight < WEAK) !== weak) continue;
    const m = p.re.exec(s);
    if (!m) continue;
    return p.out.replace(/\{#(\d)\}/g, (_, i) => translateWith(d, m[Number(i) + 1], depth + 1));
  }
  return null;
}

function translateWith(d: Compiled, s: string, depth = 0): string {
  if (!s || !HAS_LETTERS.test(s)) return s;
  const cached = d.cache.get(s);
  if (cached !== undefined) return cached;
  let out: string | null = d.exact.get(s) ?? null;
  if (out === null) {
    // Check exact dictionary match after stripping leading symbols/spaces ("· Draws most enemy…").
    // Doing this before patterns prevents partial matches like "{0} attacks {1}." from hijacking an exact entry.
    const edge = EDGES.exec(s);
    if (edge && (edge[1] || edge[3]) && edge[2]) {
      const exactInner = d.exact.get(edge[2]);
      if (exactInner !== undefined) out = edge[1] + exactInner + edge[3];
    }
  }
  if (out === null) out = lookup(d, s, depth);
  if (out === null) {
    // Exact dictionary match ignoring a single trailing period or exclamation mark ("Embarrassed!", "Tap Water.").
    const pm = /^([\s\S]+?)([.!])$/.exec(s);
    if (pm) {
      const exactBase = d.exact.get(pm[1]);
      if (exactBase !== undefined) out = exactBase + pm[2];
    }
  }
  if (out === null) {
    // Walking find / trailing reward chip: "🔎 A coin under a bench. Finders keepers. 🪙 +1"
    const fm = /^([\s\S]+?\.)\s+(\p{Extended_Pictographic}\uFE0F?)\s+([\s\S]+)$/u.exec(s);
    if (fm) {
      const left = translateWith(d, fm[1], depth + 1);
      const right = translateWith(d, fm[3], depth + 1);
      if (left !== fm[1] || right !== fm[3]) out = `${left} ${fm[2]} ${right}`;
    }
  }
  if (out === null) {
    // Spaces around: " Lv 3", " 👊 Bare fists".
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
    if ((m[1] || m[3]) && m[2]) {
      const inner = lookup(d, m[2], depth) ?? lookup(d, m[2], depth, true);
      if (inner !== null) out = m[1] + inner + m[3];
    }
  }
  if (out === null) {
    // Emoji or symbols in front ("📣 Read the new lines"), spaces around.
    const m = EDGES.exec(s)!;
    if ((m[1] || m[3]) && m[2]) {
      const inner = lookup(d, m[2], depth) ?? lookup(d, m[2], depth, true);
      if (inner !== null) out = m[1] + inner + m[3];
    }
  }
  if (out === null) {
    // Quoted: “Reply anyway.”
    const m = /^([“"«(])([\s\S]+)([”"»)])$/.exec(s);
    const inner = m && translateWith(d, m[2], depth + 1);
    if (m && inner !== m[2]) out = m[1] + inner + m[3];
  }
  if (out === null) {
    // Same enemy more than once ("Veteran Pigeon B"), levels ("… Lv3").
    const m = /^(.+?)( [A-HS]| Lv ?\d+)$/.exec(s);
    const inner = m && translateWith(d, m[1], depth + 1);
    if (m && inner !== m[1]) out = inner + m[2];
  }
  if (out === null) {
    // Lists and labels glued together: translate each piece.
    for (const sep of [' · ', '\n', ' | ', ': ', ', ']) {
      if (!s.includes(sep)) continue;
      const parts = s.split(sep);
      const tr = parts.map((p) => translateWith(d, p, depth + 1));
      if (tr.some((t, i) => t !== parts[i])) {
        out = tr.join(sep);
        break;
      }
    }
  }
  out ??= lookup(d, s, depth, true) ?? s;
  if (d.cache.size > 5000) d.cache.clear();
  d.cache.set(s, out);
  return out;
}

/** Translates English text into the current language (unchanged in English or when missing). */
export function tr(s: string): string {
  const d = dict(lang);
  return d ? translateWith(d, s) : s;
}

/** True if the text has a translation in the language (for tests and the coverage check). */
export function hasTranslation(s: string, l: Lang = 'it'): boolean {
  const d = dict(l);
  if (!d) return true;
  return d.exact.has(s) || translateWith(d, s) !== s;
}

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  lang = l;
  try {
    writeLang(l);
  } catch {
    /* private mode: the choice lasts until reload */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}

/** Called at boot. A saved choice wins; otherwise new players get the phone's language. */
export function initLang(
  hasSave: boolean,
  read: () => string | null = () => null,
  write: (l: Lang) => void = () => {},
): void {
  readLang = read;
  writeLang = write;
  let l: string | null = null;
  try {
    l = readLang();
  } catch {
    /* ignore */
  }
  if (l !== 'en' && l !== 'it') {
    // Existing players keep English (what they had); new ones follow the phone.
    l = !hasSave && typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('it') ? 'it' : 'en';
  }
  setLang(l as Lang);
}

/** For tests: switch language without touching storage. */
export function useLang(l: Lang): void {
  lang = l;
}

/** The static parts of index.html (bottom bar, buttons). Keeps the English in a data attribute. */
export function translateStatic(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    el.dataset.en ??= el.textContent ?? '';
    el.textContent = tr(el.dataset.en);
  });
  root.querySelectorAll<HTMLElement>('[aria-label]').forEach((el) => {
    el.dataset.enLabel ??= el.getAttribute('aria-label') ?? '';
    el.setAttribute('aria-label', tr(el.dataset.enLabel));
  });
}
