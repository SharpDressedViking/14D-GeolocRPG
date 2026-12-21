/**
 * Italian. The texts are in ./it/*.txt as pairs of lines: "< English" (exactly as the
 * game writes it) then "> Italiano". "#" starts a comment. {0}, {1} are placeholders.
 * A literal line break inside a text is written \n.
 */
import { parsePairs } from './parse';

const files = import.meta.glob('./it/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const IT: Record<string, string> = Object.assign({}, ...Object.entries(files).sort().map(([f, src]) => parsePairs(src, f)));
