import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { HoursDesk } from '../desk/service.js';
import { Vault } from '../desk/vault.js';
import { seedMergeScenario } from '../desk/merge-demo.js';
import { makeServer, listen, close } from '../desk/http.js';
import { useFiles } from './files.js';
import { probePage, stats, ready, viewport, conditions } from './measure.js';

const clock = () => new Date('2026-12-08T23:00:00Z');
const BUDGET_BYTES = 7 * 1024;

async function confirmClaim(page, note) {
  await page.getByRole('combobox', { name: '核验结果' }).selectOption('accepted');
  await page.getByRole('textbox', { name: '核验说明' }).fill(note);
  await page.getByRole('button', { name: '确认核验', exact: true }).click();
  await ready(page, 'inspect');
}

async function journey(browser, assets, mode) {
  const folder = await mkdtemp(join(tmpdir(), 'merge-chromium-'));
  const file = join(folder, 'merge.json');
  const desk = new HoursDesk(new Vault(file), clock);
  const seeded = seedMergeScenario(desk);
  const server = await makeServer(desk, assets);
  const probe = await probePage(browser);
  const { page } = probe;
  const faults = [];
  page.on('pageerror', error => faults.push(error.message));
  let cold;
  try {
    const origin = await listen(server);

    // 1) 移动冷页打开普通（尚未合并的）旧档，到可操作：默认入口脚本传输预算
    await page.goto(origin + '/?mode=' + mode + '&student=linold');
    await ready(page, 'home');
    cold = await stats(probe, 'home');
    assert.equal(cold.scripts.length, 1, '冷启动只应加载默认入口一个脚本');
    assert.match(cold.scripts[0].path, new RegExp('/scripts/' + mode + '/home\\.js$'));
    if (mode === 'compact') {
      assert.ok(cold.scriptBytes <= BUDGET_BYTES,
        '默认入口累计脚本传输 ' + cold.scriptBytes + ' B 超过 7 KiB');
      assert.ok(cold.scripts[0].decoded <= BUDGET_BYTES);
    }
    assert.equal(await page.locator('#total').textContent(), '360');
    assert.equal(await page.locator('#records tr').count(), 3);
    assert.deepEqual(faults, []);

    // 2) 核对原档：打开旧档重叠服务申请与历史凭证，链接可下载且带当时身份
    await page.locator('#records button[data-claim="H1"]').click();
    await ready(page, 'inspect');
    await page.getByText('已认定 · v1 · 150 分钟', { exact: true }).waitFor();
    const oldDownload = page.waitForEvent('download');
    await page.getByRole('link', { name: '下载 v1', exact: true }).first().click();
    const download = await oldDownload;
    assert.equal(download.suggestedFilename(), 'H1-v1.json');
    const oldCert = await page.evaluate(async url => {
      const response = await fetch(url);
      return { status: response.status, body: await response.json() };
    }, '/api/claims/H1/certificate?version=1');
    assert.equal(oldCert.status, 200);
    assert.equal(oldCert.body.student.id, 'linold');
    assert.equal(oldCert.body.student.title, '林知夏');
    assert.match(oldCert.body.student.unit, /旧院系 · 图书资料系/);
    assert.equal(oldCert.body.decision.minutes, 150);

    // 3) 切到新档核对
    await page.selectOption('#select-person select[name="student"]', 'linnew');
    await page.getByRole('button', { name: '查看档案', exact: true }).click();
    await ready(page, 'home');
    assert.equal(await page.locator('#total').textContent(), '360');
    assert.equal(await page.locator('#records button[data-claim="H2"]').count(), 1);

    // 4) 进入台内合并流程，生成合并拟认
    await page.getByRole('button', { name: '档案合并', exact: true }).click();
    await ready(page, 'merge');
    await page.getByRole('button', { name: '生成合并拟认', exact: true }).click();
    await ready(page, 'merge');
    await page.getByText('当前拟采用总量').waitFor();
    await page.getByText('420 分钟', { exact: true }).first().waitFor();
    await page.getByText('重叠已核减').waitFor();
    await page.getByText('核减 60 分钟').first().waitFor();
    await page.getByText(/VCH-1123-07/).first().waitFor();
    await page.getByText(/纸质签到表/).waitFor();
    await page.getByText(/归属待判定历史/).waitFor();
    assert.equal(await page.getByRole('button', { name: '确认合并并办结' }).isDisabled(), true);
    const proposalStats = await stats(probe, 'merge');

    // 5) 合并拟认所依据的旧档证明在核对期间更新（v1 -> v2）
    desk.intake('qin', {
      request: 'merge-acc-proof-v2-' + mode + '-' + Date.now(), actor: 'qin',
      student: 'linold', event: 'reading', rev: 2, start: 540, end: 660,
      note: '更正：阅览室签到时间修正',
    });
    await page.getByRole('button', { name: '刷新合并拟认', exact: true }).click();
    await ready(page, 'merge');
    await page.locator('#stale-review').waitFor();
    await page.getByText('所依据证明 v1 已更新为 v2').waitFor();
    await page.locator('#stale-review').getByText('08:30–10:00', { exact: true }).waitFor();
    const proofDiff = await page.locator('#stale-review .proof-diff').first().textContent();
    assert.match(proofDiff, /08:30–10:30/);
    assert.match(proofDiff, /09:00–11:00/);
    await page.getByText(/下一步：请在原申请 H3 中按新版证明重新核验/).waitFor();

    // 6) 到原档申请按新版证明重核（真实 Chromium 办理）
    await page.getByRole('button', { name: '去原档重核', exact: true }).click();
    await ready(page, 'inspect');
    await page.getByText('当前出勤证明 v2').waitFor();
    await page.getByText('60 分钟', { exact: true }).first().waitFor();
    await confirmClaim(page, '按更正版证明重核阅览室');
    await page.getByText('已认定 · v2 · 60 分钟', { exact: true }).waitFor();
    const readingDownload = page.waitForEvent('download');
    await page.getByRole('link', { name: '下载 v2', exact: true }).first().click();
    assert.equal((await readingDownload).suggestedFilename(), 'H3-v2.json');

    // 7) 返回到合并拟认：重看部分清除，拟认变为 390
    await page.goBack();
    await ready(page, 'merge');
    await page.waitForFunction(() => !document.querySelector('#stale-review'));
    await page.getByText('390 分钟', { exact: true }).first().waitFor();

    // 8) 有权人员对归属不明历史作出判定（同场并集）
    await page.getByRole('combobox', { name: '归属判定方式' }).selectOption('union');
    await page.getByRole('textbox', { name: '归属判定说明' })
      .fill('核对纸质签到表 VCH-1123-07 与两位主管记录，按同场时间并集采用');
    await page.getByRole('button', { name: '记录归属判定', exact: true }).click();
    await ready(page, 'merge');
    await page.getByText(/已由 lu 判定为「认定同一场服务，按时间并集采用」/).waitFor();
    await page.getByText('570 分钟', { exact: true }).first().waitFor();
    assert.equal(await page.getByRole('button', { name: '确认合并并办结' }).isDisabled(), false);

    // 9) 确认合并办结
    await page.getByRole('textbox', { name: '合并确认说明' }).fill('重叠核减、互不相交区段保留，归属已判定，同意办结');
    await page.getByRole('button', { name: '确认合并并办结', exact: true }).click();
    await ready(page, 'merge');
    await page.getByText('合并已办结').first().waitFor();
    await page.getByText('合并后当前有效总量').waitFor();
    await page.getByText('570 分钟', { exact: true }).first().waitFor();
    await page.getByText('合并可采用 570 分钟').waitFor();
    for (const label of ['旧档与新档重叠核减', '仅旧档有效区段', '仅新档有效区段', '归属判定采用']) {
      await page.getByText(label, { exact: true }).first().waitFor();
    }
    await page.getByText(/旧档 H3 v2（林知夏·旧院系 · 图书资料系）/).waitFor();
    const resultStats = await stats(probe, 'merge');

    // 10) 再次进入：整页打开普通档案页，经服务端渲染的合并入口进入已办结合并
    await page.goto(origin + '/?mode=' + mode + '&student=linnew');
    await ready(page, 'home');
    const chip = page.locator('[data-merge="M1"]');
    await chip.waitFor();
    assert.match(await chip.textContent(), /M1 · 合并已办结 · 570 分钟/);
    await chip.click();
    await ready(page, 'merge');
    await page.locator('#detail').getByText('合并已办结').first().waitFor();
    await page.locator('#detail').getByText('合并可采用 570 分钟').waitFor();
    await page.locator('#detail').getByText(/旧档 H1 v1（林知夏·旧院系 · 图书资料系）/).waitFor();
    const reenterStats = await stats(probe, 'merge');

    // 11) 在界面再次提交同一次合并：幂等，不生成重复记录
    await page.getByRole('button', { name: '再次提交同一合并', exact: true }).click();
    await page.getByText(/未生成重复记录/).waitFor();

    assert.deepEqual(faults, []);

    // 12) 持久化与重启后的生效结果、旧档口径
    const raw = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(raw.merges.length, 1);
    assert.equal(raw.claims.length, 6);
    const restarted = new HoursDesk(new Vault(file), clock);
    assert.deepEqual(restarted.listMerges().map(item => [item.id, item.status, item.minutes]), [['M1', 'confirmed', 570]]);
    assert.equal(restarted.mergeReport('M1', '2026-11').minutes, 570);
    assert.equal(restarted.report('linold', '2026-11').minutes, 330);
    assert.equal(restarted.report('linnew', '2026-11').minutes, 360);
    const duplicatePair = desk.createMerge('lu', {
      request: 'merge-acc-dup-pair-' + mode + '-' + Date.now(), actor: 'lu',
      oldStudent: 'linold', newStudent: 'linnew',
    });
    assert.equal(duplicatePair.created, false);
    assert.equal(duplicatePair.merge.id, 'M1');

    return {
      mode,
      cold: { scriptBytes: cold.scriptBytes, decoded: cold.scripts[0].decoded, scripts: cold.scripts.length, shift: cold.shift },
      proposal: { scriptBytes: proposalStats.scriptBytes, shift: proposalStats.shift },
      result: { scriptBytes: resultStats.scriptBytes, shift: resultStats.shift },
      reenter: { scriptBytes: reenterStats.scriptBytes },
      faults,
    };
  } finally {
    await probe.context.close();
    await close(server);
    await rm(folder, { recursive: true, force: true });
  }
}

const folder = await mkdtemp(join(tmpdir(), 'merge-chromium-root-'));
let browser;
try {
  const assets = await useFiles(join(folder, 'release'));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const compact = await journey(browser, assets, 'compact');
  const full = await journey(browser, assets, 'full');
  assert.ok(compact.cold.scriptBytes <= BUDGET_BYTES);
  assert.ok(compact.cold.scriptBytes < full.cold.scriptBytes * 0.25);
  console.log(JSON.stringify({ chromium: browser.version(), viewport, conditions, compact, full }, null, 2));
  console.log('MERGE ACCEPTANCE OK: 7KiB entry =', compact.cold.scriptBytes, 'B');
} finally {
  if (browser) await browser.close();
  await rm(folder, { recursive: true, force: true });
}
