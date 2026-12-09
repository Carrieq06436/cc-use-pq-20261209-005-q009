import { d as status, s as select, e as element, b as button, a as bar, f as field, g as table, i as intervals } from './forms-62272f12.js';

const states = { accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };

function overview(decision) {
  return [decision.version, 'v' + decision.proofRev, states[decision.status], decision.minutes, decision.note];
}

async function mount(context, record, target) {
  if (record.history.length < 2) {
    target.replaceChildren(status('需要先有两份正式凭证'));
    return;
  }
  const options = record.history.map(row => ({ id: row.version, title: 'v' + row.version }));
  const left = select('对照原版', options);
  const right = select('对照新版', options);
  left.value = String(options.at(-1).id);
  right.value = String(options[0].id);
  const results = element('div', { 'aria-live': 'polite' });
  let generation = 0;

  async function compare() {
    const epoch = ++generation;
    const query = new URLSearchParams({ left: left.value, right: right.value });
    try {
      const result = await context.request('/api/claims/' + record.id + '/compare?' + query);
      if (!context.active() || !target.isConnected || epoch !== generation) return;
      results.replaceChildren(
        status('认定净变化 ' + result.change + ' 分钟'),
        table(['票面', '证明', '状态', '分钟', '理由'], [overview(result.earlier), overview(result.later)]),
        element('div', { class: 'columns' },
          element('section', { class: 'paper' }, element('h3', {}, '新增区段'), intervals(result.added)),
          element('section', { class: 'paper' }, element('h3', {}, '减少区段'), intervals(result.removed))),
      );
    } catch (error) {
      if (context.active() && epoch === generation) results.replaceChildren(status(error.message, 'alert'));
    }
  }

  left.addEventListener('change', compare);
  right.addEventListener('change', compare);
  const dismiss = button('关闭凭证对照', () => {
    generation++;
    target.replaceChildren();
  });
  target.replaceChildren(element('h2', {}, '凭证变更'),
    bar(field('原版本', left), field('新版本', right), dismiss), results);
  await compare();
}

export { mount };
