import { count, remaining } from './allocate.js';
import { missing, shift } from './rules.js';

function present(record) {
  return {
    version: record.version,
    status: record.status,
    minutes: record.minutes,
    proofRev: record.proof.rev,
    note: record.note,
  };
}

function diff(left, right) {
  return left.flatMap(row => remaining(row, right));
}

export function compareClaim(claim, left, right) {
  const earlier = claim.decisions.find(item => item.version === left);
  const later = claim.decisions.find(item => item.version === right);
  if (!earlier || !later) throw missing('certificate', '选择的凭证版本不存在');
  const added = diff(later.segments, earlier.segments);
  const removed = diff(earlier.segments, later.segments);
  return {
    id: claim.id, day: shift(claim.event).day,
    earlier: present(earlier), later: present(later),
    added, removed,
    change: count(added) - count(removed),
  };
}
