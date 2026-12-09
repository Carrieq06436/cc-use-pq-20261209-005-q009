import { s as select, e as element, t as title, a as bar, f as field, b as button, m as minutes, g as table, i as intervals, d as status } from './forms-62272f12.js';

async function render(context) {
  const period = select('选择月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const record = element('div', { id: 'monthly-lines', 'aria-live': 'polite' });
  let selection = 0;

  async function open() {
    const revision = ++selection;
    try {
      const data = await context.request('/api/students/' + context.student + '/report?month=' + period.value);
      if (!context.active() || selection !== revision) return;
      const days = data.items.map(day => element('section', { class: 'paper' },
        element('h2', {}, day.day + ' · ' + minutes(day.minutes)),
        table(['申请', '活动', '认定区段', '凭证'], day.entries.map(item => [
          item.id, context.catalog.shifts.find(shift => shift.id === item.event).title, intervals(item.segments),
          element('a', { href: '/api/claims/' + item.id + '/certificate?version=' + item.version, download: true },
            '下载 ' + item.id + ' v' + item.version),
        ]))));
      record.replaceChildren(status('合计 ' + minutes(data.minutes)), ...days);
    } catch (error) {
      if (context.active() && selection === revision) record.replaceChildren(status(error.message, 'alert'));
    }
  }

  period.addEventListener('change', open);
  context.detail.replaceChildren(title('月度工时凭证', '查看当前有效工时及每项认定对应的凭证。'),
    bar(button('返回档案', () => context.open('home')), field('服务月份', period)), record);
  await open();
}

export { render };
