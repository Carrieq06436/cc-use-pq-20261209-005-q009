import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { seedMergeScenario } from '../desk/merge-demo.js';
import { intersectRows } from '../hours/merge.js';

const clock = () => new Date('2026-12-08T23:00:00Z');
const code = name => error => error.code === name;
let serial = 0;
const request = () => 'merge-test-' + ++serial + '-' + Math.random().toString(36).slice(2, 8);

async function openDesk(t) {
  const folder = await mkdtemp(join(tmpdir(), 'hours-merge-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'archive.json');
  const desk = new HoursDesk(new Vault(file), clock);
  const seeded = seedMergeScenario(desk);
  return { desk, file, ids: seeded.ids };
}

function createMerge(desk, pair = { oldStudent: 'linold', newStudent: 'linnew' }) {
  return desk.createMerge('lu', { request: request(), actor: 'lu', ...pair });
}

function resolveUnion(desk, id, issueId, choice = 'union', note = '核对凭证原件后判定') {
  return desk.resolveMergeIssue(id, 'lu', { request: request(), actor: 'lu', issueId, choice, note });
}

function confirmCurrent(desk, id) {
  const workspace = desk.merge(id);
  return desk.confirmMerge(id, 'lu', {
    request: request(), actor: 'lu', revision: workspace.merge.revision,
    expectedMinutes: workspace.plan.totals.adoptedMinutes,
    rows: workspace.plan.ledger, note: '合并核对无误，办结',
  });
}

test('区间交集按半开区间计算，端点相接不重叠', () => {
  assert.deepEqual(intersectRows([{ start: 540, end: 690 }], [{ start: 690, end: 780 }]), []);
  assert.deepEqual(intersectRows([{ start: 540, end: 690 }], [{ start: 630, end: 780 }]),
    [{ start: 630, end: 690 }]);
});

test('初始合并拟认消除同日重叠，保留两边互不相交区段并挂起归属不明历史', async t => {
  const { desk } = await openDesk(t);
  const created = createMerge(desk);
  assert.equal(created.created, true);
  const plan = created.plan;
  assert.equal(created.merge.id, 'M1');
  assert.deepEqual(plan.totals, {
    rawOldMinutes: 360, rawNewMinutes: 360, rawTotalMinutes: 720,
    taggedMinutes: 480, adoptedMinutes: 420, overlapRemovedMinutes: 60,
    heldMinutes: 240, resolutionDroppedMinutes: 0, openIssues: 1, staleCount: 0,
    byMonth: { '2026-11': 420 },
  });
  assert.deepEqual(plan.ledger.map(row => [row.day, row.start, row.end, row.minutes]), [
    ['2026-11-20', 540, 780, 240],
    ['2026-11-21', 510, 600, 90],
    ['2026-11-21', 660, 750, 90],
  ]);
  assert.equal(plan.ledger[0].sources.length, 2);
  assert.deepEqual(plan.overlapPairs.map(pair => [pair.id, pair.regions, pair.removedMinutes]),
    [['ov-H1-H2', [{ start: 630, end: 690 }], 60]]);
  assert.equal(plan.issues[0].id, 'attr-H5-H6');
  assert.match(plan.issues[0].reason, /VCH-1123-07/);
  assert.match(plan.issues[0].nextStep, /纸质签到表/);
  assert.throws(() => confirmCurrent(desk, 'M1'), code('merge-unresolved'));
});

test('归属判定后按选择进入总量：并集 600、仅旧档 540、不予采用 420', async t => {
  const { desk } = await openDesk(t);
  createMerge(desk);
  const issueId = desk.merge('M1').plan.issues[0].id;

  const union = resolveUnion(desk, 'M1', issueId, 'union');
  assert.equal(union.plan.totals.adoptedMinutes, 600);
  assert.deepEqual(union.plan.ledger.at(-1), {
    day: '2026-11-23', start: 600, end: 780, minutes: 180,
    sources: [
      { source: 'old', student: 'linold', title: '林知夏', unit: '旧院系 · 图书资料系',
        claimId: 'H5', version: 1, proofRev: 1, officer: 'tang' },
      { source: 'new', student: 'linnew', title: '林知夏', unit: '新院系 · 社区发展学院',
        claimId: 'H6', version: 1, proofRev: 1, officer: 'tang' },
    ],
    issueIds: ['attr-H5-H6'],
  });
  const done = confirmCurrent(desk, 'M1');
  assert.equal(done.result.minutes, 600);
  assert.equal(done.merge.status, 'confirmed');
  assert.equal(desk.mergeReport('M1', '2026-11').minutes, 600);

  // 另一份全新档案对验证其它判定选择
  const other = createMerge(desk, { oldStudent: 'linold', newStudent: 'mao' });
  assert.equal(other.merge.id, 'M2');
  // mao 没有任何记录，不存在归属事项；直接确认应得到 linold 全部 360
  const maoPlan = desk.merge('M2').plan;
  assert.equal(maoPlan.totals.adoptedMinutes, 360);
});

test('选择仅旧档或排除时，存疑新档段不进入合并', async t => {
  for (const [choice, expected] of [['old', 540], ['new', 540], ['exclude', 420]]) {
    const { desk } = await openDesk(t);
    createMerge(desk);
    const issueId = desk.merge('M1').plan.issues[0].id;
    const resolved = resolveUnion(desk, 'M1', issueId, choice);
    assert.equal(resolved.plan.totals.adoptedMinutes, expected, choice);
    const done = confirmCurrent(desk, 'M1');
    assert.equal(done.result.minutes, expected, choice);
    const report = desk.mergeReport('M1', '2026-11');
    assert.equal(report.minutes, expected, choice);
  }
});

test('拟认依据的证明更新后标出需重看部分，原申请重核后拟认刷新才可办结', async t => {
  const { desk, ids } = await openDesk(t);
  createMerge(desk);
  const issueId = desk.merge('M1').plan.issues[0].id;
  resolveUnion(desk, 'M1', issueId);

  desk.intake('qin', {
    request: request(), actor: 'qin', student: 'linold', event: 'reading', rev: 2,
    start: 540, end: 660, note: '更正：阅览室签到时间修正',
  });
  const moved = desk.merge('M1');
  assert.equal(moved.plan.stale.length, 1);
  assert.equal(moved.plan.stale[0].claimId, ids.oldReading);
  assert.equal(moved.plan.stale[0].proofRev, 1);
  assert.equal(moved.plan.stale[0].currentProofRev, 2);
  assert.deepEqual(moved.plan.stale[0].segments, [{ start: 510, end: 600 }]);
  assert.throws(() => confirmCurrent(desk, 'M1'), code('merge-proof-moved'));

  const inspect = desk.inspect(ids.oldReading);
  assert.equal(inspect.candidate.minutes, 60);
  desk.confirm(ids.oldReading, 'qin', {
    request: request(), actor: 'qin', status: 'accepted', version: inspect.version,
    proofRev: inspect.proofRev, expectedMinutes: inspect.candidate.minutes,
    segments: inspect.candidate.segments, note: '按更正版证明重核',
  });
  const refreshed = desk.merge('M1');
  assert.equal(refreshed.plan.stale.length, 0);
  assert.equal(refreshed.plan.totals.adoptedMinutes, 570);

  const done = confirmCurrent(desk, 'M1');
  assert.equal(done.result.minutes, 570);
  const readingRow = done.result.ledger.find(row => row.day === '2026-11-21' && row.sources.some(s => s.claimId === ids.oldReading));
  assert.deepEqual([readingRow.start, readingRow.end, readingRow.minutes], [540, 600, 60]);
});

test('同一对档案重复发起与重复办结均幂等，重启后只有一份合并和六条原申请', async t => {
  const { desk, file } = await openDesk(t);
  const first = createMerge(desk);
  const second = createMerge(desk);
  assert.equal(second.created, false);
  assert.equal(second.merge.id, first.merge.id);

  const issueId = desk.merge('M1').plan.issues[0].id;
  resolveUnion(desk, 'M1', issueId);
  const done = confirmCurrent(desk, 'M1');
  const retry = desk.confirmMerge('M1', 'lu', {
    request: request(), actor: 'lu', revision: 99, expectedMinutes: 1, rows: [], note: '再次提交同一次合并',
  });
  assert.equal(retry.alreadyConfirmed, true);
  assert.equal(retry.result.minutes, done.result.minutes);

  const restarted = new HoursDesk(new Vault(file), clock);
  assert.deepEqual(restarted.listMerges().map(item => item.id), ['M1']);
  assert.equal(restarted.merge('M1').merge.status, 'confirmed');
  assert.equal(restarted.mergeReport('M1', '2026-11').minutes, 600);
  assert.equal(restarted.home('linold').claims.length, 3);
  assert.equal(restarted.home('linnew').claims.length, 3);
  // 旧凭证与当时身份仍然可查
  const cert = restarted.certificate('H1', 1);
  assert.equal(cert.student.id, 'linold');
  assert.equal(cert.student.title, '林知夏');
  assert.match(cert.student.unit, /图书资料系/);
  assert.equal(cert.decision.minutes, 150);
  assert.equal(restarted.certificate('H2', 1).student.unit, '新院系 · 社区发展学院');
  // 原档月度保持各自历史口径
  assert.equal(restarted.report('linold', '2026-11').minutes, 360);
  assert.equal(restarted.report('linnew', '2026-11').minutes, 360);
});

test('合并权限、配对与并发版本有明确拒绝', async t => {
  const { desk } = await openDesk(t);
  assert.throws(() => desk.createMerge('qin', { request: request(), actor: 'qin',
    oldStudent: 'linold', newStudent: 'linnew' }), code('merge-officer'));
  assert.throws(() => createMerge(desk, { oldStudent: 'linold', newStudent: 'linold' }), code('merge-pair'));
  createMerge(desk);
  assert.throws(() => desk.confirmMerge('M1', 'lu', { request: request(), actor: 'lu',
    revision: 99, expectedMinutes: 420, rows: [], note: '过时版本' }), code('merge-moved'));
  assert.throws(() => desk.resolveMergeIssue('M1', 'lu', { request: request(), actor: 'lu',
    issueId: 'attr-H1-H2', choice: 'union', note: '错误编号' }), code('merge-issue'));
  assert.throws(() => desk.merge('M9'), code('merge'));
});

test('合并报告给出每条采用区段的实际归属与原凭证链接', async t => {
  const { desk } = await openDesk(t);
  createMerge(desk);
  const issueId = desk.merge('M1').plan.issues[0].id;
  resolveUnion(desk, 'M1', issueId);
  confirmCurrent(desk, 'M1');
  const report = desk.mergeReport('M1', '2026-11');
  const labels = report.days.flatMap(day => day.rows.map(row => row.attribution));
  assert.deepEqual(labels, ['旧档与新档重叠核减', '仅旧档有效区段', '仅新档有效区段', '归属判定采用']);
  const overlapRow = report.days[0].rows[0];
  assert.deepEqual(overlapRow.links.map(link => link.url), [
    '/api/claims/H1/certificate?version=1', '/api/claims/H2/certificate?version=1']);
  assert.equal(overlapRow.links[0].identity.unit, '旧院系 · 图书资料系');
  assert.equal(overlapRow.links[1].identity.unit, '新院系 · 社区发展学院');
  assert.throws(() => desk.mergeReport('M1', '2025-11'), code('period'));
});
