import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvedOf, count, overlap, quote, remaining, totalOf } from '../hours/allocate.js';
import { identity, historyOf, proofOf, recordProof, shareOf, submission } from '../hours/evidence.js';
import { integer, interval, period, person, shift, words } from '../hours/rules.js';
import { explainDay, organizationReport, auditTsv } from '../hours/reconcile.js';
import { compareClaim } from '../hours/comparison.js';
import { blank } from '../desk/vault.js';

const span = (start, end) => ({ start, end });
const code = name => error => error.code === name;
const proof = (rev, options = {}) => submission({
  student: 'jia', event: 'shelf', rev, start: 540, end: 700, note: '图书整理的本地出勤记录', ...options,
});

test('占用边界是半开区间，端点相接没有重叠', () => {
  assert.equal(overlap(span(10, 20), span(20, 25)), false);
  assert.equal(overlap(span(10, 20), span(19, 25)), true);
  assert.deepEqual(remaining(span(10, 30), [span(0, 10), span(30, 70)]), [span(10, 30)]);
  assert.deepEqual(remaining(span(10, 30), [span(0, 31)]), []);
  assert.deepEqual(remaining(span(10, 30), [span(12, 30)]), [span(10, 12)]);
});

test('多个交错占用合并后按顺序留下不相交的区段', () => {
  const blockers = [span(45, 90), span(10, 15), span(20, 32), span(17, 25), span(32, 37)];
  const result = remaining(span(12, 70), blockers);
  assert.deepEqual(result, [span(15, 17), span(37, 45)]);
  assert.equal(count(result), 10);
  assert.deepEqual(blockers[2], span(20, 32));
  assert.deepEqual(remaining(span(0, 20), [span(3, 5), span(7, 8), span(11, 12)]),
    [span(0, 3), span(5, 7), span(8, 11), span(12, 20)]);
});

test('计算结果与逐分钟参考在多种重复、空区段和顺序下保持一致', () => {
  let state = 6829;
  const int = max => {
    state = (state * 48271) % 2147483647;
    return state % max;
  };
  for (let run = 0; run < 200; run++) {
    const window = span(2 + int(20), 25 + int(30));
    const occupied = Array.from({ length: int(15) }, () => {
      const start = int(50);
      return span(start, start + 1 + int(15));
    });
    const expected = [];
    for (let minute = window.start; minute < window.end; minute++) {
      if (!occupied.some(row => row.start <= minute && row.end > minute)) expected.push(minute);
    }
    const result = remaining(window, occupied);
    const actual = result.flatMap(row => Array.from({ length: row.end - row.start }, (_, index) => row.start + index));
    assert.deepEqual(actual, expected, JSON.stringify({ window, occupied }));
    assert.equal(count(result), expected.length);
  }
});

test('只用同日同人最新有效决定占用，排除正在复核的原凭证', () => {
  const data = blank();
  const accept = segments => ({ version: 1, status: 'accepted', segments, minutes: count(segments) });
  const fixture = (id, student, event, decisions) => ({ id, student, event, decisions });
  data.claims.push(
    fixture('H1', 'jia', 'shelf', [accept([span(555, 620), span(650, 670)])]),
    fixture('H2', 'jia', 'help', [accept([span(680, 700)])]),
    fixture('H3', 'mao', 'help', [accept([span(620, 650)])]),
    fixture('H4', 'jia', 'reading', [accept([span(520, 700)])]),
  );
  assert.deepEqual(approvedOf(data, 'jia', '2026-11-20', 'H2').map(item => item.id), ['H1']);
  const result = quote(data, data.claims[1], span(600, 750));
  assert.deepEqual(result.blockers, ['H1']);
  assert.deepEqual(result.segments, [span(620, 650), span(670, 750)]);
  assert.equal(result.minutes, 110);
  data.claims[0].decisions.push({ status: 'withdrawn', version: 2, segments: [], minutes: 0 });
  assert.deepEqual(quote(data, data.claims[1], span(600, 750)).segments, [span(600, 750)]);
});

test('活动、格式和申请时段均有明确的输入边界', () => {
  const event = shift('shelf');
  assert.deepEqual(interval(span(540, 780), event), span(540, 780));
  assert.throws(() => interval(span(539, 781), event), code('number'));
  assert.throws(() => interval(span(550, 550), event), code('interval'));
  assert.throws(() => interval(null, event), code('number'));
  assert.throws(() => integer('2', 0), code('number'));
  assert.throws(() => integer(1.01, 0), code('number'));
  assert.throws(() => period('2026-10'), code('period'));
  assert.equal(period('2026-12'), '2026-12');
  assert.throws(() => person('unknown'), code('person'));
  assert.throws(() => shift('unknown'), code('shift'));
  assert.equal(words(' 现场交接 '), '现场交接');
  assert.throws(() => words('   '), code('note'));
});

test('转录式收录判定按志愿者与活动隔离，晚到证明不会覆盖', () => {
  const data = blank();
  const v1 = proof(1);
  const v3 = proof(3, { end: 660 });
  assert.equal(recordProof(data, v1).result, 'accepted');
  assert.equal(recordProof(data, v3).result, 'accepted');
  assert.equal(recordProof(data, proof(2)).result, 'older');
  assert.equal(recordProof(data, v1).result, 'duplicate');
  assert.throws(() => recordProof(data, proof(1, { end: 699 })), code('proof-conflict'));
  recordProof(data, proof(1, { student: 'mao' }));
  assert.equal(identity('jia', 'shelf'), 'jia/shelf');
  assert.deepEqual(historyOf(data, 'jia', 'shelf').map(item => item.rev), [1, 3]);
  assert.equal(proofOf(data, 'jia', 'shelf').end, 660);
  assert.equal(proofOf(data, 'jia', 'shelf', 1).end, 700);
  assert.equal(proofOf(data, 'mao', 'shelf').rev, 1);
  assert.throws(() => proofOf(data, 'jia', 'shelf', 2), code('proof'));
  assert.deepEqual(historyOf(data, 'mao', 'help'), []);
});

test('认定只用证据与申报交集，端点相接不足以形成申请', () => {
  const evidence = proof(1, { start: 600, end: 680 });
  assert.deepEqual(shareOf(evidence, span(550, 620)), span(600, 620));
  assert.deepEqual(shareOf(evidence, span(640, 690)), span(640, 680));
  assert.deepEqual(shareOf(evidence, span(550, 720)), span(600, 680));
  assert.throws(() => shareOf(evidence, span(550, 600)), code('outside-proof'));
  assert.throws(() => shareOf(evidence, span(680, 690)), code('outside-proof'));
});

test('同日公开可查视图区分待核验、有效区间和未占用证明', () => {
  const data = blank();
  const record = proof(1);
  recordProof(data, record);
  recordProof(data, proof(1, { event: 'help', start: 630, end: 780 }));
  data.claims.push({
    id: 'H1', student: 'jia', event: 'shelf', start: 540, end: 700,
    decisions: [{ status: 'accepted', version: 1, minutes: 160, segments: [span(540, 700)], proof: record }],
  }, { id: 'H2', student: 'jia', event: 'help', start: 630, end: 780, decisions: [] });
  const daily = explainDay(data, 'jia', '2026-11-20');
  assert.equal(daily.activeMinutes, 160);
  assert.deepEqual(daily.officeMinutes, { library: 160 });
  assert.deepEqual(daily.references.map(item => item.decision), ['accepted', 'pending']);
  assert.deepEqual(daily.offers.map(item => item.minutes), [0, 80]);
  assert.deepEqual(daily.offers[1].unallocated, [span(700, 780)]);
});

test('当前月度只显示最后处置，组织可识别换过证明的已办事项', () => {
  const data = blank();
  const original = proof(1);
  recordProof(data, original);
  recordProof(data, proof(2, { end: 650 }));
  data.claims.push({
    id: 'H1', student: 'jia', event: 'shelf', start: 540, end: 700,
    decisions: [{ status: 'accepted', version: 1, minutes: 160, segments: [span(540, 700)], proof: original }],
  });
  assert.equal(totalOf(data, 'jia', '2026-11').minutes, 160);
  assert.deepEqual(totalOf(data, 'jia', '2026-12').items, []);
  assert.equal(totalOf(data, 'mao', '2026-11').minutes, 0);
  const result = organizationReport(data, 'library', '2026-11');
  assert.equal(result.minutes, 160);
  assert.equal(result.toReconcile, 1);
  assert.equal(result.pending, 0);
  assert.match(auditTsv(result), /H1\t2026-11-20\t图书整理\tjia\t1\t2\t160/);
  assert.deepEqual(organizationReport(data, 'community', '2026-11').entries, []);
});

test('凭证比较保留同量不同区段、反向对照与缺失结果', () => {
  const before = { version: 1, status: 'accepted', minutes: 30, proof: proof(1), segments: [span(550, 580)], note: '初核' };
  const after = { version: 2, status: 'accepted', minutes: 30, proof: proof(2), segments: [span(570, 600)], note: '重核' };
  const claim = { id: 'H1', event: 'shelf', decisions: [before, after] };
  const result = compareClaim(claim, 1, 2);
  assert.equal(result.change, 0);
  assert.deepEqual(result.added, [span(580, 600)]);
  assert.deepEqual(result.removed, [span(550, 570)]);
  assert.deepEqual(compareClaim(claim, 2, 1).removed, result.added);
  assert.deepEqual(compareClaim(claim, 1, 1).added, []);
  assert.equal(result.later.proofRev, 2);
  assert.throws(() => compareClaim(claim, 3, 2), code('certificate'));
});
