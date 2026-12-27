// Pixel art icons. Every emoji that has a sprite in data/sprites.ts is swapped for an <img> wherever it
// appears in the page (map markers, menus, combat, toasts), so game data can keep using emoji as ids.
import { SPRITES } from '../data/sprites';
import type { IconStyle } from '../types';

export const ICON_STYLES: { id: IconStyle; name: string }[] = [
  { id: 'neon', name: 'Neon' },
  { id: 'sepia', name: 'Sepia' },
  { id: 'emoji', name: 'Emoji' },
];

const NEON: Record<string, string> = {
  o: '#12131a', w: '#f4f1e8', k: '#b8bccb', K: '#5a5f75', a: '#ffcc33', A: '#d48a1c', r: '#e8434b', R: '#9c2337',
  b: '#3d8be0', B: '#234f9c', g: '#4fd06a', G: '#23864a', e: '#ff8a2a', E: '#c4541a', n: '#b0703c', N: '#6e3f22',
  p: '#b061e0', P: '#5b3a8c', s: '#f2b48c', S: '#c98a6a',
};
const SEPIA_TONES = ['#2b1d14', '#6b4a2f', '#b58b5a', '#f1dfb8'];
const SEPIA_MAP: Record<string, number> = {
  o: 0, w: 3, k: 2, K: 1, a: 2, A: 1, r: 2, R: 1, b: 2, B: 1, g: 2, G: 1, e: 2, E: 1, n: 2, N: 1, p: 2, P: 1, s: 3, S: 2,
};
const SEPIA: Record<string, string> = Object.fromEntries(Object.entries(SEPIA_MAP).map(([k, v]) => [k, SEPIA_TONES[v]]));
const BG = {
  neon: { fill: 'rgba(255,255,255,0.13)', rim: 'rgba(255,255,255,0.28)' },
  sepia: { fill: 'rgba(241,223,184,0.9)', rim: '#6b4a2f' },
};

const SCALE = 4; // source pixels per sprite pixel; the browser scales the image down smoothly
const GRID = 32;
const BG_GRID = 40;
const RIM = 8; // thickness of the backdrop's rim, in source pixels

let style: IconStyle = 'neon';
let withBg = true;
const cache = new Map<string, string>();

/** Data URL of one sprite. `bg` adds the round backdrop. */
export function spriteUrl(key: string, st: Exclude<IconStyle, 'emoji'>, bg: boolean): string | null {
  const sp = SPRITES[key];
  if (!sp) return null;
  const ck = `${key}|${st}|${bg}`;
  const hit = cache.get(ck);
  if (hit) return hit;
  const n = bg ? BG_GRID : GRID;
  const c = document.createElement('canvas');
  c.width = c.height = n * SCALE;
  const x = c.getContext('2d')!;
  if (bg) {
    const r = (n * SCALE) / 2;
    x.beginPath();
    x.arc(r, r, r - RIM * 0.6, 0, Math.PI * 2);
    x.fillStyle = BG[st].fill;
    x.fill();
    x.lineWidth = RIM;
    x.strokeStyle = BG[st].rim;
    x.stroke();
  }
  const pal = st === 'neon' ? NEON : SEPIA;
  const rows = sp.rows;
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const ox = Math.floor((n - w) / 2);
  const oy = Math.floor((n - h) / 2);
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const col = pal[row[i]];
      if (!col) continue;
      x.fillStyle = col;
      x.fillRect((i + ox) * SCALE, (j + oy) * SCALE, SCALE, SCALE);
    }
  });
  const url = c.toDataURL('image/png');
  cache.set(ck, url);
  return url;
}

const KEYS = Object.keys(SPRITES).sort((a, b) => b.length - a.length);
const RE = new RegExp(`(${KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\uFE0F?`, 'gu');
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'TITLE', 'OPTION']);

/** Map markers already draw their own circle, so their sprite never gets a second one. */
function inMarker(el: Element | null): boolean {
  return !!el?.closest('.leaflet-marker-icon');
}

function setSrc(img: HTMLImageElement): void {
  const key = img.dataset.px!;
  if (style === 'emoji') return;
  img.src = spriteUrl(key, style, withBg && !inMarker(img))!;
}

function makeImg(emoji: string, key: string, parent: Element | null): HTMLImageElement {
  const img = document.createElement('img');
  img.className = 'px';
  img.alt = emoji;
  img.draggable = false;
  img.dataset.px = key;
  if (style !== 'emoji') img.src = spriteUrl(key, style, withBg && !inMarker(parent))!;
  return img;
}

function swapText(t: Text): void {
  const parent = t.parentElement;
  if (!parent || SKIP.has(parent.tagName) || parent.closest('.no-px')) return;
  const s = t.data;
  RE.lastIndex = 0;
  if (!RE.test(s)) return;
  RE.lastIndex = 0;
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of s.matchAll(RE)) {
    // Part of a joined emoji (e.g. 🧑‍🤝‍🧑): leave the whole sequence as an emoji.
    if (s[m.index! - 1] === '\u200D' || s[m.index! + m[0].length] === '\u200D') continue;
    if (m.index! > last) frag.append(s.slice(last, m.index));
    frag.append(makeImg(m[0], m[1], parent));
    last = m.index! + m[0].length;
  }
  // Nothing swapped (only joined emoji): leave the node alone, or the observer would loop forever.
  if (last === 0) return;
  if (last < s.length) frag.append(s.slice(last));
  t.replaceWith(frag);
}

function scan(root: Node): void {
  if (style === 'emoji') return;
  if (root.nodeType === Node.TEXT_NODE) return swapText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  texts.forEach(swapText);
}

/** Turns emoji back into text (used when switching to the Emoji style). */
function restoreAll(): void {
  document.querySelectorAll<HTMLImageElement>('img.px').forEach((img) => img.replaceWith(img.alt));
}

let started = false;

export function startPixelIcons(): void {
  if (started) return;
  started = true;
  scan(document.body);
  new MutationObserver((muts) => {
    if (style === 'emoji') return;
    for (const m of muts) {
      if (m.type === 'characterData') scan(m.target);
      else m.addedNodes.forEach((n) => scan(n));
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}

export function setIconPrefs(st: IconStyle, bg: boolean): void {
  const wasEmoji = style === 'emoji';
  style = st;
  withBg = bg;
  document.body.classList.toggle('px-bg', bg && st !== 'emoji');
  if (st === 'emoji') return restoreAll();
  if (wasEmoji) scan(document.body);
  document.querySelectorAll<HTMLImageElement>('img.px').forEach(setSrc);
}
