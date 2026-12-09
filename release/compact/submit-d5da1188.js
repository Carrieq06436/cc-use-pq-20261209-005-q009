import { s as select, e as element, o as operation, t as title, b as button, f as field, a as bar, c as span, d as status, g as table } from './forms-62272f12.js';

async function render(context) {
  const upload = context.input === 'upload';
  const event = select('服务活动', context.catalog.shifts);
  const start = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const end = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const rev = element('input', { type: 'number', min: 1, step: 1, value: 1 });
  const note = element('textarea', { rows: 4, maxlength: 240 });
  const details = element('p', { class: 'caption' });
  const output = element('div', {});
  const history = element('div', {});
  let generation = 0;

  async function readProof() {
    const revision = ++generation;
    const params = new URLSearchParams({ student: context.student, event: event.value });
    try {
      const existing = await context.request('/api/evidence?' + params);
      if (!context.active() || revision !== generation) return;
      history.replaceChildren(existing.length
        ? table(['已有证明', '覆盖时间', '说明'], existing.map(row => ['v' + row.rev, span(row), row.note]))
        : status('尚无出勤证明'));
      if (upload) rev.value = (existing[0]?.rev ?? 0) + 1;
    } catch (error) {
      if (context.active() && revision === generation) history.replaceChildren(status(error.message, 'alert'));
    }
  }

  function chosenEvent() {
    return context.catalog.shifts.find(item => item.id === event.value);
  }

  function resetSpan() {
    const active = chosenEvent();
    details.textContent = active.day + ' · ' + span(active);
    start.value = active.start;
    end.value = active.end;
    action.reset();
    readProof();
  }

  const action = operation(context, upload ? '录入该版证明' : '提交工时申请', output, async key => {
    if (!start.value || !end.value || (upload && !rev.value)) throw Error('请填写时间区间与版本');
    const request = { event: event.value, start: Number(start.value), end: Number(end.value), note: note.value };
    if (upload) {
      const activity = chosenEvent();
      const actor = context.catalog.offices.find(item => item.id === activity.office).officer;
      const reply = await context.write('/api/evidence', {
        ...request, actor, student: context.student, rev: Number(rev.value),
      }, key);
      if (!context.active()) return;
      const labels = { accepted: '证明已收录', older: '已保留较新的证明', duplicate: '证明完全重复' };
      output.replaceChildren(status(labels[reply.result] + ' · v' + reply.proof.rev));
      await readProof();
      action.reset();
    } else {
      const reply = await context.write('/api/students/' + context.student + '/apply', request, key);
      if (context.active()) await context.open('inspect', reply.claim.id);
    }
  });

  event.addEventListener('change', resetSpan);
  for (const input of [start, end, rev, note]) input.addEventListener('input', action.reset);

  context.detail.replaceChildren(
    title(upload ? '收录出勤证明' : '登记工时', '使用当日 0 时起的分钟数填写活动范围。'),
    button('返回档案', () => context.open('home')),
    element('section', { class: 'paper' },
      bar(field('服务活动', event), upload ? field('证明版次', rev) : null), details,
      bar(field('起始分钟', start), field('结束分钟', end)),
      field('办理说明', note), action.control, output),
    history,
  );
  resetSpan();
}

export { render };
