/** Parses a translation file: "< English" then "> translation" lines (see it.ts). */
export function parsePairs(src: string, file = ''): Record<string, string> {
  const out: Record<string, string> = {};
  let en: string | null = null;
  src.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.startsWith('#')) return;
    const text = line.slice(2).replace(/\\n/g, '\n');
    if (line.startsWith('< ')) {
      if (en !== null) throw new Error(`${file}:${i + 1}: "${en}" has no translation`);
      en = text;
    } else if (line.startsWith('> ')) {
      if (en === null) throw new Error(`${file}:${i + 1}: translation without English line`);
      out[en] = text;
      en = null;
    } else throw new Error(`${file}:${i + 1}: line must start with "< ", "> " or "#"`);
  });
  if (en !== null) throw new Error(`${file}: "${en}" has no translation`);
  return out;
}
