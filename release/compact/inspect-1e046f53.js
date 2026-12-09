import { e as element, b as button, t as title, a as bar, d as status, m as minutes, c as span, i as intervals, g as table, s as select, o as operation, f as field } from './forms-62272f12.js';

const labels = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

function latestProof(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '当前出勤证明 v' + record.proof.rev),
    element('p', {}, span(record.proof) + ' · ' + record.proof.note),
    record.needsReview ? status('正式凭证仍保留原证明，当前可复核新版。') : null,
  );
}

function evidence(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '可认定区段'),
    element('p', { id: 'quote' }, minutes(record.candidate.minutes)),
    intervals(record.candidate.segments),
    record.candidate.blockers.length ? status('已被以下申请认定：' + record.candidate.blockers.join('、')) : null,
  );
}

function records(data) {
  return element('section', { class: 'paper', id: 'decision-history' },
    element('h2', {}, '核验历史'),
    data.history.length ? table(['凭证', '结果', '有效工时', '理由'], data.history.map(row => [
      element('a', {
        href: '/api/claims/' + data.id + '/certificate?version=' + row.version,
        download: true,
      }, '下载 v' + row.version),
      labels[row.status], minutes(row.minutes), row.note,
    ])) : status('还没有正式凭证'),
  );
}

function confirm(context, record) {
  const choices = [
    { id: 'accepted', title: '认定上列可用工时' },
    { id: 'rejected', title: '不认定' },
  ];
  if (record.status === 'accepted') choices.push({ id: 'withdrawn', title: '撤回认定' });
  const type = select('核验结果', choices);
  const notes = element('textarea', { rows: 3, maxlength: 240 });
  const output = element('div', {});
  const office = context.catalog.offices.find(item => item.id === record.event.office);
  const submit = operation(context, '确认核验', output, async key => {
    const approve = type.value === 'accepted';
    await context.write('/api/claims/' + record.id + '/confirm', {
      actor: office.officer,
      status: type.value,
      version: record.version,
      proofRev: record.proofRev,
      expectedMinutes: approve ? record.candidate.minutes : 0,
      segments: approve ? record.candidate.segments : [],
      note: notes.value,
    }, key);
    if (context.active()) await context.open('inspect', record.id);
  });
  type.addEventListener('change', submit.reset);
  notes.addEventListener('input', submit.reset);
  return element('section', { class: 'paper' },
    element('h2', {}, '主管组织核验'), element('p', {}, office.title),
    field('核验结果', type), field('核验说明', notes), submit.control, output,
  );
}

async function render(context) {
  const record = await context.request('/api/claims/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const comparison = element('section', { class: 'paper extra' });
  const compare = button('对照两版凭证', async () => {
    compare.disabled = true;
    try {
      const { mount } = await import('./compare-c1fd04ae.js');
      if (context.active()) await mount(context, record, comparison);
    } catch (error) {
      if (context.active()) comparison.replaceChildren(status(error.message, 'alert'));
    } finally {
      compare.disabled = false;
    }
  });
  compare.disabled = record.history.length < 2;
  const breakdown = element('section', { class: 'paper', id: 'breakdown' });
  const showDay = button('查看同日分布', async () => {
    showDay.disabled = true;
    try {
      const { mountDay } = await import('./day-view-3bfc87cc.js');
      if (context.active()) await mountDay(context, record, breakdown);
    } catch (error) {
      if (context.active()) breakdown.replaceChildren(status(error.message, 'alert'));
    } finally {
      showDay.disabled = false;
    }
  });
  context.detail.replaceChildren(
    title('工时申请 ' + record.id, person.title + ' · ' + record.event.title + ' · ' + record.event.day),
    bar(button('返回档案', () => context.open('home')), button('刷新核验', () => context.open('inspect', record.id))),
    status(labels[record.status] + ' · v' + record.version + ' · ' + minutes(record.minutes)),
    element('section', { class: 'paper' },
      element('h2', {}, '申报范围'), element('p', {}, span(record.requested) + ' · ' + record.note)),
    element('div', { class: 'columns' },
      element('div', {}, latestProof(record), evidence(record)),
      confirm(context, record)),
    bar(showDay, compare), breakdown, records(record), comparison,
  );
}

export { render };
