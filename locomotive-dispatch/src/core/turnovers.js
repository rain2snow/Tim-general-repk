/**
 * Saved shift turnovers, for the next dispatcher: { by, start, end, text } (ISO times, plain text),
 * newest first, the last KEEP_TURNOVERS only. Pure: used by ui/turnoverStore.js and functions/api/turnovers.js.
 */
export const KEEP_TURNOVERS = 5;
export const MAX_TURNOVER_TEXT = 64 * 1024;

const isIso = (v) => typeof v === 'string' && !isNaN(Date.parse(v));

/** Why `t` is not a turnover, or ''. */
export function turnoverError(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'Expected { by, start, end, text }.';
  if (typeof t.by !== 'string' || !t.by.trim() || t.by.length > 60) return '"by" must be a name of 1 to 60 characters.';
  if (!isIso(t.start) || !isIso(t.end)) return '"start" and "end" must be ISO times.';
  if (typeof t.text !== 'string' || t.text.length > MAX_TURNOVER_TEXT) return `"text" must be text of at most ${MAX_TURNOVER_TEXT} characters.`;
  return '';
}

const sameTurnover = (a, b) => a.by === b.by && a.end === b.end;

/** `list` plus `adds`, without duplicates (same dispatcher and end time), newest first, the last KEEP_TURNOVERS. */
export function addTurnovers(list, ...adds) {
  const out = [];
  for (const t of [...adds, ...list]) {
    if (!turnoverError(t) && !out.some((o) => sameTurnover(o, t))) out.push({ by: t.by, start: t.start, end: t.end, text: t.text });
  }
  return out.sort((a, b) => b.end.localeCompare(a.end)).slice(0, KEEP_TURNOVERS);
}

/** A stored value as a turnover list (anything malformed dropped). */
export const parseTurnovers = (v) => addTurnovers(Array.isArray(v) ? v : []);

/** Download name, from the local end time: turnover_2026-12-07_1944_T-Chung.txt */
export function turnoverFileName(t) {
  const d = new Date(t.end), p = (n) => String(n).padStart(2, '0');
  return `turnover_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}_${t.by.trim().replace(/[^\w.-]+/g, '-')}.txt`;
}
