import { shift } from './rules.js';

export const count = rows => rows.reduce((sum, row) => sum + row.end - row.start, 0);

export function overlap(left, right) {
  return left.start < right.end && right.start < left.end;
}

export function compress(rows) {
  const ordered = rows.slice().sort((left, right) => left.start - right.start || left.end - right.end);
  const result = [];
  for (const row of ordered) {
    const last = result.at(-1);
    if (last && last.end >= row.start) last.end = Math.max(last.end, row.end);
    else result.push({ start: row.start, end: row.end });
  }
  return result;
}

export function remaining(window, occupied) {
  const blockers = compress(occupied.filter(item => overlap(window, item)));
  let position = window.start;
  const segments = [];
  for (const blocker of blockers) {
    if (blocker.start > position) segments.push({ start: position, end: blocker.start });
    position = Math.max(position, blocker.end);
  }
  if (position < window.end) segments.push({ start: position, end: window.end });
  return segments;
}

export function approvedOf(state, student, day, exclude) {
  return state.claims.flatMap(claim => {
    if (claim.id === exclude || claim.student !== student || shift(claim.event).day !== day) return [];
    const decision = claim.decisions.at(-1);
    return decision?.status === 'accepted' ? [{ id: claim.id, ...decision }] : [];
  });
}

export function quote(state, claim, span) {
  const occupied = approvedOf(state, claim.student, shift(claim.event).day, claim.id);
  const segments = remaining(span, occupied.flatMap(item => item.segments));
  const blockers = occupied.filter(item => item.segments.some(segment => overlap(span, segment))).map(item => item.id);
  return { segments, blockers, minutes: count(segments) };
}

export function totalOf(state, student, month) {
  const days = new Map();
  for (const claim of state.claims) {
    if (claim.student !== student) continue;
    const event = shift(claim.event);
    if (!event.day.startsWith(month)) continue;
    const selected = claim.decisions.at(-1);
    if (selected?.status !== 'accepted') continue;
    if (!days.has(event.day)) days.set(event.day, []);
    days.get(event.day).push({
      id: claim.id, event: claim.event, version: selected.version,
      minuteCount: selected.minutes, segments: selected.segments,
    });
  }
  const items = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, entries]) =>
    ({ day, entries, minutes: entries.reduce((sum, item) => sum + item.minuteCount, 0) }));
  return { student, month, items, minutes: items.reduce((sum, item) => sum + item.minutes, 0) };
}
