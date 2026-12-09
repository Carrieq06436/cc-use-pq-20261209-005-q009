import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { HoursDesk } from '../desk/service.js';
import { Vault } from '../desk/vault.js';
import { sample } from '../desk/demo.js';
import { makeServer, listen, close } from '../desk/http.js';
import { useFiles } from './files.js';
import { probePage, stats, ready, viewport, conditions } from './measure.js';

const clock = () => new Date('2026-12-08T23:00:00Z');

async function choose(page, name, stage) {
  await page.getByRole('button', { name, exact: true }).click();
  await ready(page, stage);
}

async function confirm(page, statusText, note) {
  await page.getByRole('combobox', { name: '核验结果' }).selectOption(statusText);
  await page.getByRole('textbox', { name: '核验说明' }).fill(note);
  await page.getByRole('button', { name: '确认核验' }).click();
  await ready(page, 'inspect');
}

async function journey(browser, assets, file, mode) {
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  const server = await makeServer(desk, assets);
  const probe = await probePage(browser);
  const { page } = probe;
  try {
    const faults = [];
    page.on('pageerror', error => faults.push(error.message));
    const origin = await listen(server);
    await page.goto(origin + '/?mode=' + mode);
    await ready(page, 'home');
    const initial = await stats(probe, 'home');
    assert.equal(await page.locator('#total').textContent(), '0');
    await choose(page, 'H1', 'inspect');
    const inspect = await stats(probe, 'inspect');
    await page.getByText('150 分钟', { exact: true }).waitFor();
    await confirm(page, 'accepted', '馆内签到一致');
    await page.getByText('已认定 · v1 · 150 分钟', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    assert.equal(await page.locator('#total').textContent(), '150');

    await choose(page, 'H2', 'inspect');
    await page.getByText('已被以下申请认定：H1', { exact: true }).waitFor();
    assert.equal(await page.locator('#quote').textContent(), '90 分钟');
    await confirm(page, 'accepted', '仅认定空余时间');
    await page.getByText('已认定 · v1 · 90 分钟', { exact: true }).waitFor();
    await page.getByRole('button', { name: '查看同日分布', exact: true }).click();
    await page.getByText('2026-11-20 · 已认定 240 分钟', { exact: true }).waitFor();
    const breakdown = await stats(probe, 'inspect');
    await choose(page, '返回档案', 'home');

    await choose(page, '收录出勤', 'submit');
    await page.getByText('图书馆纸面签到核验', { exact: true }).waitFor();
    await page.getByRole('spinbutton', { name: '结束分钟' }).fill('660');
    await page.getByRole('textbox', { name: '办理说明' }).fill('减少误录的三十分钟');
    await page.getByRole('button', { name: '录入该版证明', exact: true }).click();
    await page.getByText('证明已收录 · v2', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    await page.getByText('证明有新版', { exact: true }).waitFor();
    await choose(page, 'H1', 'inspect');
    await confirm(page, 'accepted', '按更正版本核验');
    await page.getByText('已认定 · v2 · 120 分钟', { exact: true }).waitFor();
    await page.getByRole('button', { name: '对照两版凭证', exact: true }).click();
    await page.getByText('认定净变化 -30 分钟', { exact: true }).waitFor();
    await page.getByText('11:00–11:30', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    await choose(page, '月度凭证', 'report');
    const report = await stats(probe, 'report');
    await page.getByText('合计 210 分钟', { exact: true }).waitFor();
    const business = await page.locator('#monthly-lines').innerText();
    const restarted = new HoursDesk(new Vault(file), clock);
    const previous = restarted.certificate('H1', 1);
    const current = restarted.certificate('H1', 2);
    assert.equal(previous.decision.minutes, 150);
    assert.equal(current.decision.minutes, 120);
    assert.equal(restarted.report('jia', '2026-11').minutes, 210);
    await choose(page, '返回档案', 'home');
    await choose(page, '组织清册', 'office');
    const office = await stats(probe, 'office');
    await page.getByText('已认定 120 分钟 · 待核验 0 项 · 有新版 0 项', { exact: true }).waitFor();
    assert.deepEqual(faults, []);
    return { initial, inspect, breakdown, report, office, business, previous, current };
  } finally {
    await probe.context.close();
    await close(server);
  }
}

function has(stage, component) {
  return stage.scripts.some(script => script.path.includes('/' + component + '-'));
}

const folder = await mkdtemp(join(tmpdir(), 'hours-chromium-'));
let browser;
try {
  const files = await useFiles(join(folder, 'release'));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const full = await journey(browser, files, join(folder, 'full.json'), 'full');
  const compact = await journey(browser, files, join(folder, 'compact.json'), 'compact');
  assert.equal(compact.business, full.business);
  assert.deepEqual(compact.previous, full.previous);
  assert.deepEqual(compact.current, full.current);
  assert.ok(compact.initial.scriptBytes > 0 && compact.initial.scriptBytes < full.initial.scriptBytes * 0.55);
  assert.equal(compact.initial.scripts.length, 1);
  assert.ok(!compact.initial.network.some(resource => resource.type === 'fetch'));
  assert.ok(has(compact.inspect, 'inspect'));
  assert.ok(!has(compact.inspect, 'day-view') && !has(compact.inspect, 'report'));
  assert.ok(has(compact.breakdown, 'day-view') && has(compact.report, 'report') && has(compact.office, 'office-view'));
  for (const result of [full, compact]) {
    assert.equal(result.initial.viewport, result.initial.width);
    assert.ok(result.initial.shift <= 0.08);
    assert.ok(result.initial.at > 0 && result.inspect.at > 0 && result.report.at > 0 && result.office.at > 0);
  }
  console.log(JSON.stringify({ chromium: browser.version(), viewport, conditions, compact, full }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(folder, { recursive: true, force: true });
}
