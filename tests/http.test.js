import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build, useFiles } from '../delivery/files.js';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { sample } from '../desk/demo.js';
import { close, listen, makeServer } from '../desk/http.js';

async function server(t) {
  const dir = await mkdtemp(join(tmpdir(), 'test-hours-http-'));
  const release = join(dir, 'release');
  const desk = new HoursDesk(new Vault(join(dir, 'service.json')), () => new Date('2026-12-08T23:00:00Z'));
  sample(desk);
  const manifest = await build(release);
  const bugs = [];
  const listener = await makeServer(desk, await useFiles(release), { error: issue => bugs.push(issue) });
  const origin = await listen(listener);
  t.after(async () => {
    await close(listener);
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(bugs, []);
  });
  const get = (path, headers) => fetch(origin + path, { headers });
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { get, post, origin, manifest, release };
}

async function result(response, code) {
  assert.equal(response.status, code);
  const data = await response.json();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}
const record = id => '/api/claims/' + id;
function input(offer, actor, status = 'accepted', key = 'reviewed-' + offer.id + '-v' + offer.version) {
  return {
    actor, status, request: key, version: offer.version, proofRev: offer.proofRev,
    segments: status === 'accepted' ? offer.candidate.segments : [],
    expectedMinutes: status === 'accepted' ? offer.candidate.minutes : 0, note: '合成证据已核对',
  };
}

test('浏览入口直出所选同学档案，模式和身份选择保持', async t => {
  const { get } = await server(t);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  assert.match(html, /我的工时档案/);
  assert.match(html, /<button type="button" data-claim="H1">H1/);
  assert.match(html, /<script type="module" src="\/scripts\/compact\/home\.js"/);
  assert.doesNotMatch(html, /inspect-[0-9a-f]+\.js/);
  const another = await get('/?student=mao&mode=full').then(response => response.text());
  assert.match(another, /这个档案还没有申请/);
  assert.match(another, /<option value="mao" selected>/);
  assert.match(another, /\/scripts\/full\/home\.js/);
});

test('跨组织同时核验只能占用一次，旧区段需重读才可提交', async t => {
  const { get, post } = await server(t);
  const [first, second] = await Promise.all([
    get(record('H1')).then(response => response.json()), get(record('H2')).then(response => response.json()),
  ]);
  const race = await Promise.all([
    post(record('H1') + '/confirm', input(first, 'qin')),
    post(record('H2') + '/confirm', input(second, 'tang')),
  ]);
  assert.deepEqual(race.map(item => item.status).sort(), [200, 409]);
  const rejected = race.findIndex(item => item.status === 409);
  const initial = rejected ? second : first;
  const failed = await result(race[rejected], 409);
  assert.equal(failed.code, 'allocation-moved');
  const updated = await result(await get(record(initial.id)), 200);
  assert.equal(updated.candidate.minutes, 90);
  const final = await result(await post(record(initial.id) + '/confirm', input(updated, rejected ? 'tang' : 'qin')), 200);
  assert.equal(final.certificate.minutes, 90);
  const monthly = await result(await get('/api/students/jia/report?month=2026-11'), 200);
  const day = await result(await get('/api/students/jia/day?day=2026-11-20'), 200);
  assert.equal(monthly.minutes, 240);
  assert.equal(day.activeMinutes, 240);
  assert.equal(day.windows.length, 2);
  assert.equal(day.windows[0].end, day.windows[1].start);
});

test('更正、重新认定、版本对照与个人及组织汇总有一致性', async t => {
  const { get, post } = await server(t);
  const original = await result(await get(record('H1')), 200);
  const first = await result(await post(record('H1') + '/confirm', input(original, 'qin')), 200);
  assert.equal(first.certificate.version, 1);
  await result(await post('/api/evidence', {
    actor: 'qin', request: 'correct-minutes', student: 'jia', event: 'shelf',
    start: 550, end: 655, rev: 2, note: '修订签到证明',
  }), 200);
  const before = await result(await get('/api/offices/library?month=2026-11'), 200);
  assert.equal(before.toReconcile, 1);
  const check = await result(await get(record('H1')), 200);
  assert.equal(check.proofRev, 2);
  assert.equal(check.candidate.minutes, 105);
  const final = await result(await post(record('H1') + '/confirm', input(check, 'qin')), 200);
  assert.equal(final.certificate.version, 2);
  const history = await get(record('H1') + '/certificate?version=1');
  assert.equal(history.headers.get('content-disposition'), 'attachment; filename="H1-v1.json"');
  assert.equal((await result(history, 200)).decision.minutes, 150);
  const comparison = await result(await get(record('H1') + '/compare?left=1&right=2'), 200);
  assert.equal(comparison.change, -45);
  assert.deepEqual(comparison.removed, [{ start: 540, end: 550 }, { start: 655, end: 690 }]);
  const csv = await get('/api/offices/library/export?month=2026-11');
  assert.equal(csv.headers.get('content-type'), 'text/tab-separated-values; charset=utf-8');
  assert.equal(csv.headers.get('content-disposition'), 'attachment; filename="library-2026-11.tsv"');
  assert.match(await csv.text(), /H1\t2026-11-20\t图书整理\tjia\t2\t2\t105/);
});

test('公开错误保持权限、路由、格式及查询的区分', async t => {
  const { get, post, origin } = await server(t);
  const wrongMethod = await get(record('H1') + '/confirm');
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
  assert.equal((await result(wrongMethod, 405)).code, 'method');
  const data = await result(await get(record('H1')), 200);
  assert.equal((await result(await post(record('H1') + '/confirm', input(data, 'tang')), 403)).code, 'officer');
  assert.equal((await result(await get('/?mode=else'), 400)).code, 'mode');
  assert.equal((await result(await get('/?student=unlisted'), 404)).code, 'person');
  assert.equal((await result(await get('/api/students/jia/report?month=2025-11'), 400)).code, 'period');
  assert.equal((await result(await get(record('H1') + '/certificate?version=0'), 400)).code, 'version');
  assert.equal((await result(await get(record('H1') + '/certificate?version=2'), 404)).code, 'certificate');
  assert.equal((await result(await get(record('H1') + '/compare?left=1'), 400)).code, 'version');
  assert.equal((await result(await get('/api/evidence?student=jia&student=mao&event=shelf'), 400)).code, 'query');
  assert.equal((await result(await post('/api/evidence', []), 400)).code, 'json');
  assert.equal((await result(await post('/api/evidence', { padding: 'f'.repeat(40961) }), 413)).code, 'size');
  const raw = await fetch(origin + '/api/evidence', { body: '{}', method: 'POST' });
  assert.equal((await result(raw, 415)).code, 'content-type');
});

test('正式资源缓存与按需资源校验依据真实构建文件', async t => {
  const { get, manifest, release } = await server(t);
  assert.equal(manifest.files.full.length, 1);
  const start = manifest.files.compact.find(file => file.entry);
  const day = manifest.files.compact.find(file => file.source === 'day-view.js');
  assert.ok(start.bytes < manifest.files.full[0].bytes);
  const direct = await get('/scripts/compact/' + start.path);
  assert.equal(direct.headers.get('cache-control'), 'no-cache');
  const chunk = await get('/scripts/compact/' + day.path);
  assert.equal(chunk.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(Number(chunk.headers.get('content-length')), day.bytes);
  assert.equal(chunk.headers.get('etag'), '"' + day.sha256 + '"');
  const unchanged = await get('/scripts/compact/' + day.path, { 'If-None-Match': chunk.headers.get('etag') });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  assert.equal((await get('/scripts/full/' + day.path)).status, 404);
  await writeFile(join(release, 'compact', day.path), 'throw Error("伪资源")');
  await assert.rejects(useFiles(release), /交付资源校验失败/);
});

test('服务可用同一个入站操作回执抵御重复确认，同时保留新核验', async t => {
  const { get, post } = await server(t);
  const info = await result(await get(record('H1')), 200);
  const entry = input(info, 'qin');
  const first = await result(await post(record('H1') + '/confirm', entry), 200);
  const retry = await result(await post(record('H1') + '/confirm', entry), 200);
  assert.equal(retry.seq, first.seq);
  assert.equal(retry.replayed, true);
  assert.deepEqual(retry.certificate, first.certificate);
  assert.equal((await result(await post(record('H1') + '/confirm', { ...entry, note:'修改后重用' }), 409)).code, 'request-reused');
  const view = await result(await get(record('H1')), 200);
  assert.equal(view.history.length, 1);
  assert.equal(view.candidate.minutes, 150);
});
