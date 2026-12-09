import { e as element, d as status, m as minutes, a as bar, b as button, h as time, g as table, c as span, i as intervals } from './forms-62272f12.js';

function marks(data) {
  if (!data.windows.length) return status('本日还没有生效的核验');
  const start = data.windows[0].start;
  const end = data.windows.at(-1).end;
  const extent = end - start;
  const row = element('div', { class: 'day-band', 'aria-hidden': true });
  for (const segment of data.windows) {
    const width = ((segment.end - segment.start) / extent) * 100;
    const offset = ((segment.start - start) / extent) * 100;
    row.append(element('span', { style: 'left:' + offset + '%;width:' + width + '%' }));
  }
  return element('figure', { class: 'service-day' }, row,
    element('figcaption', {}, '有效时间占用 · ' + time(start) + ' 到 ' + time(end)));
}

function readClaims(context, data) {
  return table(['申请', '活动', '申报时间'], data.references.map(item => [
    button(item.id, () => context.open('inspect', item.id)), item.title, span(item),
  ]));
}

function catalog(data) {
  return table(['活动', '当前证明', '证明内尚未占用的时间'], data.offers.map(item => [
    item.title, item.proofRev ? 'v' + item.proofRev : '无', intervals(item.unallocated),
  ]));
}

async function mountDay(context, record, target) {
  const search = new URLSearchParams({ day: record.event.day });
  const data = await context.request('/api/students/' + record.student + '/day?' + search);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    element('h2', {}, '同日分布'),
    status(data.day + ' · 已认定 ' + minutes(data.activeMinutes)),
    marks(data),
    element('h3', {}, '已有申请'), readClaims(context, data),
    element('h3', {}, '证明剩余时间'), catalog(data),
    bar(button('关闭同日分布', () => target.replaceChildren())),
  );
}

export { mountDay };
