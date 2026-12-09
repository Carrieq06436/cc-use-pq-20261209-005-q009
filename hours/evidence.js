import { conflict, integer, interval, missing, person, shift, ticket, words } from './rules.js';

export function identity(student, event) {
  return student + '/' + event;
}

export function historyOf(state, student, event) {
  person(student);
  shift(event);
  return state.evidence[identity(student, event)] ?? [];
}

export function proofOf(state, student, event, rev) {
  const history = historyOf(state, student, event);
  const proof = rev === undefined ? history.at(-1) : history.find(item => item.rev === rev);
  if (!proof) throw missing('proof', '该项目没有这份出勤证明');
  return proof;
}

export function submission(fields) {
  const who = person(fields.student);
  const event = shift(fields.event);
  const voucher = ticket(fields.ticket);
  return {
    student: who.id,
    event: event.id,
    rev: integer(fields.rev, 1),
    ...interval(fields, event),
    note: words(fields.note),
    ...(voucher ? { ticket: voucher } : {}),
  };
}

export function recordProof(state, proof) {
  const key = identity(proof.student, proof.event);
  const history = state.evidence[key] ?? (state.evidence[key] = []);
  const same = history.find(item => item.rev === proof.rev);
  if (same) {
    if (JSON.stringify(same) !== JSON.stringify(proof)) {
      throw conflict('proof-conflict', '已经收到的证明版本不能改写');
    }
    return { result: 'duplicate', proof: same };
  }
  const latest = history.at(-1);
  if (latest && proof.rev < latest.rev) return { result: 'older', proof: latest };
  history.push(proof);
  return { result: 'accepted', proof };
}

export function shareOf(proof, chosen) {
  const start = Math.max(proof.start, chosen.start);
  const end = Math.min(proof.end, chosen.end);
  if (start >= end) throw conflict('outside-proof', '证明未覆盖申报时段');
  return { start, end };
}
