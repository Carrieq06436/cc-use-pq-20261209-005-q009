import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault, persist } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { sample } from '../desk/demo.js';

const clock = () => new Date('2026-12-08T23:00:00Z');
const expect = name => error => error.code === name;
let serial = 0;
const request = () => 'basic-test-' + ++serial;

async function open(t, save) {
  const folder = await mkdtemp(join(tmpdir(), 'hours-business-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'service.json');
  const desk = new HoursDesk(new Vault(file, save), clock);
  sample(desk);
  return { file, folder, desk };
}

function current(desk, id, status = 'accepted', fields = {}) {
  const base = desk.inspect(id);
  return {
    request: request(), version: base.version, proofRev: base.proof.rev, status,
    expectedMinutes: status === 'accepted' ? base.candidate.minutes : 0,
    segments: status === 'accepted' ? base.candidate.segments : [],
    note: '核对志愿服务记录', ...fields,
  };
}

function approve(desk, id, actor, fields) {
  return desk.confirm(id, actor, current(desk, id, 'accepted', fields));
}

function amend(desk, fields) {
  return desk.intake('qin', {
    request: request(), student: 'jia', event: 'shelf', rev: 2, start: 540,
    end: 660, note: '核对后更正', ...fields,
  });
}

test('初始两项真实申报，可用空间随第一个正式认定而变', async t => {
  const { desk } = await open(t);
  assert.equal(desk.home('jia').seq, 5);
  assert.equal(desk.home('jia').summary.minutes, 0);
  assert.deepEqual(desk.home('jia').claims.map(item => [item.id, item.status]), [['H1','pending'],['H2','pending']]);
  const before = current(desk, 'H2');
  const accepted = approve(desk, 'H1', 'qin');
  assert.equal(accepted.certificate.minutes, 150);
  assert.throws(() => desk.confirm('H2', 'tang', before), error =>
    error.code === 'allocation-moved' && error.details.minutes === 90);
  const second = approve(desk, 'H2', 'tang');
  assert.deepEqual(second.certificate.segments, [{ start: 690, end: 780 }]);
  assert.deepEqual(second.certificate.blockers, ['H1']);
  assert.equal(desk.report('jia', '2026-11').minutes, 240);
  assert.equal(desk.home('mao').summary.minutes, 0);
});

test('相同工时总量但区段改变时，审核员仍须拿到新核验结果', async t => {
  const { desk } = await open(t);
  amend(desk, { start: 640, end: 670 });
  approve(desk, 'H1', 'qin');
  const pending = current(desk, 'H2');
  assert.equal(pending.expectedMinutes, 120);
  amend(desk, { rev: 3, start: 660, end: 690 });
  approve(desk, 'H1', 'qin');
  assert.equal(desk.inspect('H2').candidate.minutes, 120);
  assert.notDeepEqual(desk.inspect('H2').candidate.segments, pending.segments);
  assert.throws(() => desk.confirm('H2', 'tang', pending), expect('allocation-moved'));
  assert.equal(approve(desk, 'H2', 'tang').certificate.minutes, 120);
});

test('新版证明先失效过时确认，正式历史和月度在复核前保持', async t => {
  const { desk, file } = await open(t);
  approve(desk, 'H1', 'qin');
  const original = desk.certificate('H1', 1);
  const old = current(desk, 'H1');
  amend(desk);
  assert.throws(() => desk.confirm('H1', 'qin', old), expect('proof-moved'));
  assert.equal(desk.home('jia').claims[0].needsReview, true);
  assert.equal(desk.report('jia', '2026-11').minutes, 150);
  assert.equal(desk.organization('library', '2026-11').toReconcile, 1);
  const next = approve(desk, 'H1', 'qin');
  assert.equal(next.certificate.minutes, 120);
  assert.deepEqual(desk.compare('H1', 1, 2).removed, [{ start: 660, end: 690 }]);
  assert.equal(desk.home('jia').claims[0].needsReview, false);
  const restarted = new HoursDesk(new Vault(file), clock);
  assert.deepEqual(restarted.certificate('H1', 1), original);
  assert.equal(restarted.certificate('H1', 2).decision.proof.rev, 2);
});

test('撤回释放时间，已有其他票不被静默扩大', async t => {
  const { desk } = await open(t);
  approve(desk, 'H1', 'qin');
  approve(desk, 'H2', 'tang');
  const original = desk.certificate('H2', 1);
  const withdrawn = desk.confirm('H1', 'qin', current(desk, 'H1', 'withdrawn'));
  assert.equal(withdrawn.certificate.minutes, 0);
  assert.equal(desk.inspect('H2').candidate.minutes, 150);
  assert.equal(desk.report('jia', '2026-11').minutes, 90);
  assert.deepEqual(desk.certificate('H2', 1), original);
  assert.throws(() => approve(desk, 'H2', 'tang'), expect('same-proof'));
  assert.throws(() => desk.confirm('H1', 'qin', current(desk, 'H1', 'withdrawn')), expect('withdraw-state'));
});

test('同一操作编号跨重启重发不会改变状态，变相重用会拒绝', async t => {
  const { desk, file } = await open(t);
  const args = current(desk, 'H1');
  const previous = desk.confirm('H1', 'qin', args);
  amend(desk);
  approve(desk, 'H1', 'qin');
  const restarted = new HoursDesk(new Vault(file), clock);
  const recovered = restarted.confirm('H1', 'qin', args);
  assert.equal(recovered.replayed, true);
  assert.equal(recovered.seq, previous.seq);
  assert.deepEqual(recovered.certificate, previous.certificate);
  assert.equal(restarted.inspect('H1').version, 2);
  assert.throws(() => restarted.confirm('H1', 'qin', { ...args, note: '是另一件事' }), expect('request-reused'));
  assert.throws(() => restarted.confirm('H1', 'tang', args), expect('officer'));
});

test('申报需要证据、项目资格、唯一身份及有效时间范围', async t => {
  const { desk } = await open(t);
  assert.throws(() => desk.apply('mao', { request: request(), event: 'help', start: 620, end: 650, note: '合成申报' }), expect('proof'));
  assert.throws(() => desk.apply('mao', { request: request(), event: 'reading', start: 630, end: 680, note: '工时' }), expect('outside-proof'));
  assert.throws(() => desk.apply('jia', { request: request(), event: 'shelf', start: 540, end: 620, note: '重复' }), expect('duplicate-claim'));
  assert.throws(() => amend(desk, { event: 'help', start: 620, end: 750 }), expect('officer'));
  const fields = { request: request(), event: 'reading', start: 560, end: 660, note: '帮忙整理' };
  const fixed = desk.apply('mao', fields);
  assert.equal(fixed.claim.id, 'H3');
  assert.equal(desk.inspect('H3').candidate.minutes, 70);
  assert.equal(desk.apply('mao', fields).replayed, true);
  assert.equal(desk.home('mao').claims.length, 1);
});

test('认定失败不耗用工时，证据全部冲突和旧案卷错误分开', async t => {
  const { desk } = await open(t);
  amend(desk, { end: 780 });
  desk.intake('tang', { request: request(), student:'jia', event:'help', rev:2, start:635,end:680,note:'修订' });
  approve(desk, 'H1', 'qin');
  assert.equal(desk.inspect('H2').candidate.minutes, 0);
  assert.throws(() => approve(desk, 'H2', 'tang'), expect('overlap'));
  const denied = desk.confirm('H2', 'tang', current(desk, 'H2', 'rejected'));
  assert.equal(denied.claim.status, 'rejected');
  assert.equal(denied.certificate.minutes, 0);
  assert.throws(() => approve(desk, 'H2', 'tang', { version: 0 }), expect('claim-moved'));
  assert.equal(desk.inspect('H2').history.length, 1);
});

test('磁盘写入失败可以重试，保留现有凭证与申请编号', async t => {
  let unavailable = false;
  const { desk, file, folder } = await open(t, (path, value) => {
    if (unavailable) throw Error('模拟文件暂不可写');
    persist(path, value);
  });
  const saved = await readFile(file, 'utf8');
  const input = current(desk, 'H1');
  unavailable = true;
  assert.throws(() => desk.confirm('H1', 'qin', input), /模拟文件暂不可写/);
  assert.equal(await readFile(file, 'utf8'), saved);
  assert.equal(desk.inspect('H1').status, 'pending');
  assert.equal(desk.report('jia', '2026-11').minutes, 0);
  unavailable = false;
  assert.equal(desk.confirm('H1', 'qin', input).certificate.minutes, 150);
  assert.deepEqual(await readdir(folder), ['service.json']);
});

test('重开验证拒绝改写正式引用或破坏操作回执且保留异常现场', async t => {
  const { desk, file } = await open(t);
  approve(desk, 'H1', 'qin');
  const original = await readFile(file, 'utf8');
  const broken = JSON.parse(original);
  broken.claims[0].decisions[0].proof.note = '非法回填';
  await writeFile(file, JSON.stringify(broken));
  assert.throws(() => new Vault(file), /正式凭证引用的证明已变化/);
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(broken));
  const missing = JSON.parse(original);
  delete missing.receipts[Object.keys(missing.receipts)[0]];
  await writeFile(file, JSON.stringify(missing));
  assert.throws(() => new Vault(file), /回执不完整/);
  await writeFile(file, original);
  assert.equal(new HoursDesk(new Vault(file), clock).report('jia', '2026-11').minutes, 150);
});

test('学生查到的内容是快照，组织清册的状态与证据更新各自独立', async t => {
  const { desk } = await open(t);
  const selected = desk.home('jia');
  selected.claims[0].event.title = '伪现场名称';
  desk.inspect('H1').proof.note = '不应修改';
  assert.equal(desk.inspect('H1').event.title, '图书整理');
  assert.equal(desk.inspect('H1').proof.note, '图书馆纸面签到核验');
  approve(desk, 'H1', 'qin');
  amend(desk);
  assert.equal(desk.organization('library', '2026-11').minutes, 150);
  assert.equal(desk.organization('library', '2026-11').toReconcile, 1);
  assert.equal(desk.organization('community', '2026-11').pending, 1);
  assert.equal(desk.day('jia', '2026-11-21').activeMinutes, 0);
  assert.throws(() => desk.day('jia', '2026-11-22'), expect('day'));
});
