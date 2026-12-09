import { person, shift, office, mergeOfficers } from '../hours/rules.js';
import { identity, submission } from '../hours/evidence.js';
import { count, overlap } from '../hours/allocate.js';
import { MERGE_CHOICES } from '../hours/merge.js';

const require = (truth, condition) => {
  if (!truth) throw Error('工时档案核验失败：' + condition);
};
const equivalent = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function verifyProofs(evidence) {
  for (const [key, rows] of Object.entries(evidence)) {
    require(Array.isArray(rows) && rows.length, '出勤记录为空');
    let previous = 0;
    for (const entry of rows) {
      require(identity(entry.student, entry.event) === key && entry.rev > previous &&
        equivalent(entry, submission(entry)), '证明编号或时间非法');
      previous = entry.rev;
    }
  }
}

function verifyDecision(state, claim, record, index) {
  require(record.version === index + 1 && record.officer === office(shift(claim.event).office).officer &&
    typeof record.note === 'string' && typeof record.timestamp === 'string' && Number.isFinite(Date.parse(record.timestamp)) &&
    ['accepted', 'rejected', 'withdrawn'].includes(record.status) &&
    Array.isArray(record.segments) && record.minutes === count(record.segments), '核验记录不完整');
  const proofs = state.evidence[identity(claim.student, claim.event)] ?? [];
  require(proofs.some(proof => equivalent(proof, record.proof)), '正式凭证引用的证明已变化');
  if (record.status !== 'accepted') {
    require(!record.segments.length, '未认定凭证占用时长');
    return;
  }
  require(record.minutes > 0, '已认定凭证没有工时');
  let end = Math.max(record.proof.start, claim.start);
  for (const segment of record.segments) {
    require(Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end) &&
      segment.start >= end && segment.end > segment.start &&
      segment.end <= Math.min(record.proof.end, claim.end), '核验区间超出范围或重复');
    end = segment.end;
  }
}

function verifyClaims(state) {
  const ids = new Set();
  const allocations = new Map();
  const cases = new Set();
  for (const claim of state.claims) {
    const entry = shift(claim.event);
    person(claim.student);
    const key = identity(claim.student, claim.event);
    require(!cases.has(key) && !ids.has(claim.id) && /^H[1-9]\d*$/.test(claim.id) &&
      Number(claim.id.slice(1)) < state.next && Number.isInteger(claim.start) &&
      Number.isInteger(claim.end) && claim.start >= entry.start && claim.end <= entry.end &&
      claim.start < claim.end && Array.isArray(claim.decisions), '申请身份或时间非法');
    ids.add(claim.id);
    cases.add(key);
    claim.decisions.forEach((decision, index) => verifyDecision(state, claim, decision, index));
    const latest = claim.decisions.at(-1);
    if (latest?.status !== 'accepted') continue;
    const day = claim.student + '/' + entry.day;
    const list = allocations.get(day) ?? [];
    for (const row of latest.segments) {
      require(!list.some(prior => overlap(row, prior)), '同一志愿者有重复有效工时');
      list.push(row);
    }
    allocations.set(day, list);
  }
}

function verifyMerges(state) {
  require(Array.isArray(state.merges) && Number.isSafeInteger(state.mergeNext) && state.mergeNext > 0,
    '合并档案集合非法');
  const ids = new Set();
  for (const merge of state.merges) {
    require(/^M[1-9]\d*$/.test(merge.id) && !ids.has(merge.id) &&
      Number(merge.id.slice(1)) < state.mergeNext, '合并编号非法');
    ids.add(merge.id);
    person(merge.oldStudent);
    person(merge.newStudent);
    require(merge.oldStudent !== merge.newStudent, '合并双方不能是同一档案');
    require(['open', 'confirmed'].includes(merge.status), '合并状态非法');
    require(Number.isSafeInteger(merge.revision) && merge.revision >= 1 &&
      merge.resolutions && typeof merge.resolutions === 'object' && !Array.isArray(merge.resolutions),
      '合并核对版本或归属判定非法');
    for (const [issueId, resolution] of Object.entries(merge.resolutions)) {
      require(/^attr-H[1-9]\d*-H[1-9]\d*$/.test(issueId) && MERGE_CHOICES.includes(resolution.choice) &&
        typeof resolution.note === 'string' && resolution.note.trim() &&
        mergeOfficers.some(officer => officer.id === resolution.actor), '归属判定记录不完整');
    }
    if (merge.status !== 'confirmed') continue;
    const result = merge.confirmation;
    require(result && result.status === 'confirmed' && mergeOfficers.some(officer => officer.id === result.confirmedBy) &&
      typeof result.at === 'string' && Number.isFinite(Date.parse(result.at)) &&
      typeof result.note === 'string' && Array.isArray(result.ledger), '合并办结记录不完整');
    let total = 0;
    for (const row of result.ledger) {
      require(/^\d{4}-\d{2}-\d{2}$/.test(row.day) && Number.isSafeInteger(row.start) &&
        Number.isSafeInteger(row.end) && row.end > row.start && row.minutes === row.end - row.start &&
        Array.isArray(row.sources) && row.sources.length, '合并生效区段非法');
      total += row.minutes;
    }
    require(result.minutes === total, '合并总量与生效区段不一致');
  }
}

export function audit(state) {
  require(state?.schema === 1 && Number.isSafeInteger(state.seq) && state.seq >= 0 &&
    Number.isSafeInteger(state.next) && state.next > 0 && state.evidence && state.receipts &&
    Array.isArray(state.claims), '存储格式未知');
  verifyProofs(state.evidence);
  verifyClaims(state);
  verifyMerges(state);
  const seqs = new Set();
  for (const receipt of Object.values(state.receipts)) {
    require(receipt.result && typeof receipt.signature === 'string' &&
      Number.isSafeInteger(receipt.seq) && receipt.seq > 0 && receipt.seq <= state.seq &&
      !seqs.has(receipt.seq), '回执重复或无效');
    seqs.add(receipt.seq);
  }
  require(seqs.size === state.seq, '回执不完整');
}
