import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { seedMergeScenario } from '../desk/merge-demo.js';
import { close, listen, makeServer } from '../desk/http.js';

async function server(t) {
  const dir = await mkdtemp(join(tmpdir(), 'test-merge-http-'));
  const desk = new HoursDesk(new Vault(join(dir, 'service.json')), () => new Date('2026-12-08T23:00:00Z'));
  const seeded = seedMergeScenario(desk);
  const bugs = [];
  const listener = await makeServer(desk, new Map(), { error: issue => bugs.push(issue) });
  const origin = await listen(listener);
  t.after(async () => {
    await close(listener);
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(bugs, []);
  });
  const get = path => fetch(origin + path);
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const json = async (response, status = 200) => {
    assert.equal(response.status, status);
    return response.json();
  };
  return { get, post, json, origin, desk, ids: seeded.ids, dir };
}

const key = (() => { let n = 0; return () => 'merge-http-' + (++n) + '-' + Math.random().toString(36).slice(2, 8); })();

test('合并入口需要合并核验员，创建幂等且返回完整拟认', async t => {
  const { get, post, json } = await server(t);
  assert.deepEqual(await json(await get('/api/merges')), []);
  const forbidden = await post('/api/merges', { request: key(), actor: 'qin', oldStudent: 'linold', newStudent: 'linnew' });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).code, 'merge-officer');

  const created = await json(await post('/api/merges', {
    request: key(), actor: 'lu', oldStudent: 'linold', newStudent: 'linnew',
  }), 201);
  assert.equal(created.created, true);
  assert.equal(created.merge.id, 'M1');
  assert.equal(created.plan.totals.adoptedMinutes, 420);
  assert.equal(created.plan.issues[0].id, 'attr-H5-H6');

  const again = await json(await post('/api/merges', {
    request: key(), actor: 'lu', oldStudent: 'linold', newStudent: 'linnew',
  }), 200);
  assert.equal(again.created, false);
  assert.equal(again.merge.id, 'M1');

  const workspace = await json(await get('/api/merges/M1'));
  assert.equal(workspace.merge.revision, 1);
  assert.equal(workspace.plan.ledger.length, 3);
  assert.equal((await get('/api/merges/M9')).status, 404);
  const wrongMethod = await get('/api/merges/M1/confirm');
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
});

test('完整 HTTP 核对旅程：更新重看、归属判定、办结、月度归属与旧凭证', async t => {
  const { get, post, json, ids } = await server(t);
  const created = await json(await post('/api/merges', {
    request: key(), actor: 'lu', oldStudent: 'linold', newStudent: 'linnew',
  }), 201);
  const M = created.merge.id;
  const issueId = created.plan.issues[0].id;

  // 证明更新在核对期间到达
  await json(await post('/api/evidence', {
    request: key(), actor: 'qin', student: 'linold', event: 'reading', rev: 2,
    start: 540, end: 660, note: '更正：阅览室签到时间修正',
  }), 200);
  const moved = await json(await get('/api/merges/' + M));
  assert.equal(moved.plan.stale.length, 1);
  assert.equal(moved.plan.stale[0].claimId, ids.oldReading);

  // 未处理重看与归属时确认被拒（先报归属）
  const blocked = await post('/api/merges/' + M + '/confirm', {
    request: key(), actor: 'lu', revision: moved.merge.revision,
    expectedMinutes: moved.plan.totals.adoptedMinutes, rows: moved.plan.ledger, note: '尝试办结',
  });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, 'merge-unresolved');

  // 原申请按新版证明重新核验
  const claim = await json(await get('/api/claims/' + ids.oldReading));
  assert.equal(claim.candidate.minutes, 60);
  const reviewed = await json(await post('/api/claims/' + ids.oldReading + '/confirm', {
    request: key(), actor: 'qin', status: 'accepted', version: claim.version, proofRev: claim.proofRev,
    expectedMinutes: claim.candidate.minutes, segments: claim.candidate.segments, note: '按更正版重核',
  }), 200);
  assert.equal(reviewed.certificate.minutes, 60);

  // 归属判定：同场并集
  const resolved = await json(await post('/api/merges/' + M + '/resolve', {
    request: key(), actor: 'lu', issueId, choice: 'union', note: '核对纸质凭证后按并集采用',
  }), 200);
  assert.equal(resolved.plan.stale.length, 0);
  assert.equal(resolved.plan.totals.adoptedMinutes, 570);

  // 过期版本号拒绝
  const staleConfirm = await post('/api/merges/' + M + '/confirm', {
    request: key(), actor: 'lu', revision: 1, expectedMinutes: 570, rows: resolved.plan.ledger, note: '旧版本',
  });
  assert.equal(staleConfirm.status, 409);
  assert.equal((await staleConfirm.json()).code, 'merge-moved');

  const finalWorkspace = await json(await get('/api/merges/' + M));
  const done = await json(await post('/api/merges/' + M + '/confirm', {
    request: key(), actor: 'lu', revision: finalWorkspace.merge.revision,
    expectedMinutes: finalWorkspace.plan.totals.adoptedMinutes,
    rows: finalWorkspace.plan.ledger, note: '核对无误，合并办结',
  }), 200);
  assert.equal(done.result.minutes, 570);
  assert.equal(done.merge.status, 'confirmed');

  // 同一请求编号重放返回同一回执
  const replayPayload = {
    request: 'fixed-merge-confirm-replay-0001', actor: 'lu',
    revision: done.merge.revision, expectedMinutes: 570, rows: done.result.ledger, note: '核对无误，合并办结',
  };
  const replay1 = await json(await post('/api/merges/' + M + '/confirm', replayPayload), 200);
  assert.equal(replay1.replayed, false);
  assert.equal(replay1.alreadyConfirmed, true);
  const replay2 = await json(await post('/api/merges/' + M + '/confirm', replayPayload), 200);
  assert.equal(replay2.replayed, true);
  assert.equal(replay2.seq, replay1.seq);
  assert.equal(replay2.result.minutes, 570);

  // 新操作编号再次提交同一次合并：幂等返回已办结结果，不新增记录
  const resubmit = await json(await post('/api/merges/' + M + '/confirm', {
    request: key(), actor: 'lu', revision: 99, expectedMinutes: 1, rows: [], note: '再次提交同一次合并',
  }), 200);
  assert.equal(resubmit.alreadyConfirmed, true);
  assert.equal(resubmit.result.minutes, 570);
  const list = await json(await get('/api/merges'));
  assert.equal(list.length, 1);

  // 月度归属说明与旧凭证链接
  const report = await json(await get('/api/merges/' + M + '/report?month=2026-11'), 200);
  assert.equal(report.minutes, 570);
  assert.deepEqual(report.days.map(day => [day.day, day.minutes]), [
    ['2026-11-20', 240], ['2026-11-21', 150], ['2026-11-23', 180],
  ]);
  const certOld = await (await get('/api/claims/' + ids.oldShelf + '/certificate?version=1')).json();
  assert.equal(certOld.student.id, 'linold');
  assert.equal(certOld.student.unit, '旧院系 · 图书资料系');
  assert.equal(certOld.decision.proof.ticket, undefined);
  const certOpen = await (await get('/api/claims/' + ids.oldOpen + '/certificate?version=1')).json();
  assert.equal(certOpen.decision.proof.ticket, 'VCH-1123-07');
  const oldMonthly = await json(await get('/api/students/linold/report?month=2026-11'));
  assert.equal(oldMonthly.minutes, 330);
  const newMonthly = await json(await get('/api/students/linnew/report?month=2026-11'));
  assert.equal(newMonthly.minutes, 360);
});

test('归属判定输入与合并报告月份有边界校验', async t => {
  const { post, json, get } = await server(t);
  const created = await json(await post('/api/merges', {
    request: key(), actor: 'lu', oldStudent: 'linold', newStudent: 'linnew',
  }), 201);
  const M = created.merge.id;
  const badChoice = await post('/api/merges/' + M + '/resolve', {
    request: key(), actor: 'lu', issueId: created.plan.issues[0].id, choice: 'maybe', note: 'x',
  });
  assert.equal(badChoice.status, 400);
  assert.equal((await badChoice.json()).code, 'choice');
  const noNote = await post('/api/merges/' + M + '/resolve', {
    request: key(), actor: 'lu', issueId: created.plan.issues[0].id, choice: 'old', note: '  ',
  });
  assert.equal(noNote.status, 400);
  const reportBefore = await get('/api/merges/' + M + '/report?month=2026-11');
  assert.equal(reportBefore.status, 409);
  assert.equal((await reportBefore.json()).code, 'merge-open');
  const badMonth = await get('/api/merges/' + M + '/report?month=2025-11');
  assert.equal(badMonth.status, 400);
});
