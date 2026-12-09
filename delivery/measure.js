export const viewport = { width: 401, height: 835 };
export const conditions = { latency: 70, downloadThroughput: 92160, uploadThroughput: 45056 };

export async function probePage(browser) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, ...conditions, connectionType: 'cellular3g' });
  await cdp.send('Performance.enable');
  const stream = [];
  page.on('request', request => stream.push({ path: new URL(request.url()).pathname, type: request.resourceType() }));
  await page.addInitScript(() => {
    window.hoursShifts = [];
    new PerformanceObserver(list => {
      for (const item of list.getEntries()) {
        if (!item.hadRecentInput) window.hoursShifts.push(item.value);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  return { context, page, cdp, stream };
}

export async function ready(page, view) {
  await page.waitForFunction(wanted => {
    const state = document.querySelector('#detail')?.dataset.view;
    return state === wanted || state === 'error';
  }, view);
  const message = await page.locator('#feedback').innerText();
  if (message) throw Error(message);
}

export async function stats(probe, stage) {
  const data = await probe.page.evaluate(view => {
    const scripts = performance.getEntriesByType('resource').filter(resource =>
      new URL(resource.name).pathname.startsWith('/scripts/')).map(resource => ({
      path: new URL(resource.name).pathname,
      bytes: resource.transferSize,
      decoded: resource.decodedBodySize,
      firstMs: resource.startTime,
      elapsedMs: resource.duration,
    }));
    return {
      scripts,
      scriptBytes: scripts.reduce((sum, item) => sum + item.bytes, 0),
      shift: window.hoursShifts.reduce((sum, item) => sum + item, 0),
      at: performance.getEntriesByName('hours:' + view + ':ready').at(-1)?.startTime ?? null,
      viewport: document.documentElement.clientWidth,
      width: document.documentElement.scrollWidth,
    };
  }, stage);
  const { metrics } = await probe.cdp.send('Performance.getMetrics');
  const time = name => metrics.find(entry => entry.name === name)?.value * 1000;
  return {
    ...data,
    layoutMs: time('LayoutDuration'),
    mainThreadMs: time('TaskDuration'),
    scriptMs: time('ScriptDuration'),
    network: probe.stream.slice(),
  };
}
