const selection = JSON.parse(document.querySelector('#initial').textContent);
const summary = document.querySelector('#summary');
const detail = document.querySelector('#detail');
const feedback = document.querySelector('#feedback');
const list = {
  submit: () => Promise.resolve().then(function () { return submit; }),
  inspect: () => Promise.resolve().then(function () { return inspect; }),
  report: () => Promise.resolve().then(function () { return report; }),
  office: () => Promise.resolve().then(function () { return officeView; }),
  merge: () => Promise.resolve().then(function () { return merge; }),
};
const states$1 = { pending: '待核验', accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };
let controller;
let changed = false;

async function call(path, signal, data) {
  const response = await fetch(path, data === undefined ? { signal } : {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.message), { code: result.code, details: result.details });
  return result;
}

async function reload(read, active) {
  const data = await read('/api/students/' + selection.student);
  if (!active()) return;
  const body = document.querySelector('#records');
  document.querySelector('#total').textContent = data.summary.minutes;
  body.replaceChildren();
  for (const row of data.claims) {
    const line = body.insertRow();
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.claim = row.id;
    control.textContent = row.id;
    line.insertCell().append(control);
    for (const value of [row.event.title, row.event.day, states$1[row.status], row.minutes + ' 分钟',
      row.needsReview ? '证明有新版' : 'v' + row.proofRev]) line.insertCell().textContent = value;
  }
  if (!data.claims.length) {
    const line = body.insertRow().insertCell();
    line.colSpan = 6;
    line.textContent = '这个档案还没有申请';
  }
  changed = false;
}

async function enter(view, input) {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const active = () => !signal.aborted;
  const request = (path, payload) => call(path, signal, payload);
  const outbound = view !== 'home';
  summary.hidden = outbound;
  detail.hidden = !outbound;
  detail.dataset.view = 'loading';
  detail.replaceChildren();
  feedback.textContent = changed || outbound ? '正在读取' : '';
  try {
    if (outbound) {
      const extension = await list[view]();
      if (!active()) return;
      await extension.render({ ...selection, detail, active, request, open, input,
        write(path, payload, requestId) {
          changed = true;
          return request(path, { ...payload, request: requestId });
        },
      });
    } else if (changed) {
      await reload(request, active);
    }
    if (!active()) return;
    detail.dataset.view = view;
    feedback.textContent = '';
    performance.mark('hours:' + view + ':ready');
  } catch (error) {
    if (!active()) return;
    feedback.textContent = error.message;
    detail.dataset.view = 'error';
  }
}

function open(view, input) {
  const hash = view === 'home' ? '#home' : '#' + view + (input ? '/' + input : '');
  if (location.hash !== hash) history.pushState(null, '', hash);
  return enter(view, input);
}

function follow() {
  const claim = location.hash.match(/^#inspect\/(H[1-9]\d*)$/);
  if (claim) return enter('inspect', claim[1]);
  const merge = location.hash.match(/^#merge(?:\/(M[1-9]\d*))?$/);
  if (merge) return enter('merge', merge[1]);
  if (location.hash === '#report' || location.hash === '#office') return enter(location.hash.slice(1));
  if (location.hash === '#submit/apply' || location.hash === '#submit/upload') {
    return enter('submit', location.hash.split('/')[1]);
  }
  return enter('home');
}

summary.addEventListener('click', event => {
  const claimKey = event.target.closest('[data-claim]')?.dataset.claim;
  if (claimKey) return open('inspect', claimKey);
  const mergeKey = event.target.closest('[data-merge]')?.dataset.merge;
  if (mergeKey) return open('merge', mergeKey);
  const button = event.target.closest('button')?.id;
  if (button === 'report' || button === 'office') return open(button);
  if (button === 'apply' || button === 'upload') return open('submit', button);
  if (button === 'merge') return open('merge');
});
window.addEventListener('popstate', follow);
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    changed = true;
    follow();
  }
});
follow();

function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(item => item != null));
  return node;
}

const button = (title, handler, className) =>
  element('button', { type: 'button', onclick: handler, class: className }, title);
const field = (title, input) => element('label', { class: 'field' }, element('span', {}, title), input);
const status = (message, role = 'status') => element('p', { class: 'status', role }, message);
const bar = (...items) => element('div', { class: 'buttons' }, items);
const time = point => String(Math.floor(point / 60)).padStart(2, '0') + ':' + String(point % 60).padStart(2, '0');
const span = range => time(range.start) + '–' + time(range.end);
const minutes = count => count + ' 分钟';

function select(name, rows) {
  return element('select', { 'aria-label': name },
    rows.map(item => element('option', { value: item.id }, item.title)));
}

function title(name, explanation) {
  return element('header', { class: 'intro' },
    element('h1', {}, name), explanation ? element('p', {}, explanation) : null);
}

function table(columns, rows) {
  return element('div', { class: 'tablebox' },
    element('table', {},
      element('thead', {}, element('tr', {}, columns.map(value => element('th', { scope: 'col' }, value)))),
      element('tbody', {}, rows.map(row => element('tr', {}, row.map(value => element('td', {}, value)))))));
}

function operation(context, caption, output, dispatch) {
  let key = crypto.randomUUID();
  const control = button(caption, async () => {
    control.disabled = true;
    try {
      await dispatch(key);
    } catch (error) {
      if (context.active() && error.name !== 'AbortError') {
        output.replaceChildren(status(error.message, 'alert'));
      }
    } finally {
      control.disabled = false;
    }
  }, 'primary');
  return { control, reset: () => { key = crypto.randomUUID(); } };
}

function intervals(rows) {
  return rows.length
    ? element('ul', { class: 'ranges' }, rows.map(row => element('li', {}, span(row))))
    : status('没有认定区段');
}

async function render$4(context) {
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

var submit = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$4
});

const labels$1 = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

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
      labels$1[row.status], minutes(row.minutes), row.note,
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

async function render$3(context) {
  const record = await context.request('/api/claims/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const comparison = element('section', { class: 'paper extra' });
  const compare$1 = button('对照两版凭证', async () => {
    compare$1.disabled = true;
    try {
      const { mount } = await Promise.resolve().then(function () { return compare; });
      if (context.active()) await mount(context, record, comparison);
    } catch (error) {
      if (context.active()) comparison.replaceChildren(status(error.message, 'alert'));
    } finally {
      compare$1.disabled = false;
    }
  });
  compare$1.disabled = record.history.length < 2;
  const breakdown = element('section', { class: 'paper', id: 'breakdown' });
  const showDay = button('查看同日分布', async () => {
    showDay.disabled = true;
    try {
      const { mountDay } = await Promise.resolve().then(function () { return dayView; });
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
    status(labels$1[record.status] + ' · v' + record.version + ' · ' + minutes(record.minutes)),
    element('section', { class: 'paper' },
      element('h2', {}, '申报范围'), element('p', {}, span(record.requested) + ' · ' + record.note)),
    element('div', { class: 'columns' },
      element('div', {}, latestProof(record), evidence(record)),
      confirm(context, record)),
    bar(showDay, compare$1), breakdown, records(record), comparison,
  );
}

var inspect = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$3
});

async function render$2(context) {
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

var report = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$2
});

const labels = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

async function render$1(context) {
  const office = select('主管组织', context.catalog.offices);
  const month = select('汇总月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const digest = element('div', { 'aria-live': 'polite' });
  let epoch = 0;

  async function fetchOffice() {
    const expected = ++epoch;
    const path = '/api/offices/' + office.value;
    const query = new URLSearchParams({ month: month.value });
    try {
      const report = await context.request(path + '?' + query);
      if (!context.active() || epoch !== expected) return;
      const people = new Map(context.catalog.people.map(person => [person.id, person.title]));
      const rows = report.entries.map(item => [
        button(item.id, () => context.open('inspect', item.id)),
        item.day, item.event, people.get(item.student), labels[item.outcome],
        item.awaitingCorrection ? '证明有新版' : 'v' + item.evidenceVersion,
        minutes(item.minutes),
      ]);
      digest.replaceChildren(
        status('已认定 ' + minutes(report.minutes) + ' · 待核验 ' + report.pending + ' 项 · 有新版 ' + report.toReconcile + ' 项'),
        element('a', { href: path + '/export?' + query, download: true }, '下载组织清册'),
        rows.length ? table(['申请', '日期', '活动', '志愿者', '结果', '当前证明', '工时'], rows) : status('本月没有申请'));
    } catch (error) {
      if (context.active() && epoch === expected) digest.replaceChildren(status(error.message, 'alert'));
    }
  }

  office.addEventListener('change', fetchOffice);
  month.addEventListener('change', fetchOffice);
  context.detail.replaceChildren(title('组织核验清册'),
    bar(button('返回档案', () => context.open('home')), field('主管组织', office), field('汇总月份', month)), digest);
  await fetchOffice();
}

var officeView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$1
});

const STATUS_TEXT = { open: '合并拟认中', confirmed: '合并已办结' };
const SOURCE_TEXT = { old: '旧档', new: '新档' };
const CHOICE_TEXT = {
  union: '认定同一场服务，按时间并集采用',
  old: '归属旧档，仅采用旧档区段',
  new: '归属新档，仅采用新档区段',
  exclude: '无法确认，暂不采用',
};

function personLabel(item) {
  return item.title + (item.unit ? '（' + item.unit + '）' : '');
}

function officer(context) {
  return context.catalog.mergeOfficers[0];
}

function statCard(label, value, hint, tone = '') {
  return element('div', { class: 'stat-card ' + tone },
    element('span', { class: 'stat-label' }, label),
    element('strong', { class: 'stat-value' }, value),
    hint ? element('span', { class: 'stat-hint' }, hint) : null);
}

function sourceBadge(context, ref) {
  return button(SOURCE_TEXT[ref.source] + ' ' + ref.claimId + ' v' + ref.version,
    () => context.open('inspect', ref.claimId), 'src-badge');
}

function ledgerTable(context, ledger) {
  return table(['日期', '合并后区段', '实际归属来源', '分钟'], ledger.map(row => [
    row.day,
    element('span', { class: 'range-text' }, span(row)),
    element('span', { class: 'badge-row' }, ...row.sources.map(ref => sourceBadge(context, ref))),
    minutes(row.minutes),
  ]));
}

function overlapTable(pairs) {
  if (!pairs.length) return null;
  return element('section', { class: 'paper' },
    element('h2', {}, '同日期跨档重复计工'),
    element('p', { class: 'caption' }, '下列服务在两份档案各有认定，相交分钟在合并总量中只计一次。'),
    table(['日期', '旧档认定', '新档认定', '重叠核减'], pairs.map(pair => [
      pair.day,
      pair.old.eventTitle + ' ' + span(pair.old.segments[0]) + '（' + pair.old.claimId + '）',
      pair.new.eventTitle + ' ' + span(pair.new.segments[0]) + '（' + pair.new.claimId + '）',
      element('span', { class: 'dedup' }, '核减 ' + pair.removedMinutes + ' 分钟'),
    ])),
    element('h3', {}, '重叠区段'),
    ...pairs.map(pair => element('div', { class: 'overlap-line' },
      element('strong', {}, pair.day + ' ' + pair.old.claimId + ' × ' + pair.new.claimId + '：'),
      intervals(pair.regions))),
  );
}

function stalePanel(context, stale) {
  if (!stale.length) return null;
  return element('section', { class: 'paper stale-panel', id: 'stale-review' },
    element('h2', {}, '合并拟认依据的证明有更新 · ' + stale.length + ' 部分需重看'),
    element('p', { class: 'caption' }, '正式凭证仍保留原证明；下列区段来自旧版凭证，须先在原申请按新版证明重新核验，合并拟认才会刷新。'),
    ...stale.map(item => element('article', { class: 'stale-item' },
      element('h3', {},
        button(item.claimId, () => context.open('inspect', item.claimId), 'linklike'),
        ' ' + item.event.title + ' · ' + item.event.day + ' · ' + SOURCE_TEXT[item.source] + '档案'),
      status('所依据证明 v' + item.proofRev + ' 已更新为 v' + item.currentProofRev + '，以下认定区段需要重看：', 'alert'),
      intervals(item.segments),
      element('p', { class: 'proof-diff' },
        '原证明 ' + span(item.before) + '（' + item.before.note + '） → 新证明 ' + span(item.after) + '（' + item.after.note + '）'),
      element('p', { class: 'next-step' }, '下一步：' + item.nextStep),
      bar(button('去原档重核', () => context.open('inspect', item.claimId), 'primary')))),
  );
}

function issueCard(context, merge, issue) {
  const choice = select('归属判定方式', Object.entries(CHOICE_TEXT).map(([id, title]) => ({ id, title })));
  if (issue.resolution) choice.value = issue.resolution.choice;
  const note = element('textarea', { rows: 3, maxlength: 240, placeholder: '记录核对依据与判定说明' });
  if (issue.resolution) note.value = issue.resolution.note;
  const output = element('div', {});
  const action = operation(context, '记录归属判定', output, async key => {
    if (!note.value.trim()) throw Error('请填写归属判定说明');
    await context.write('/api/merges/' + merge.id + '/resolve', {
      actor: officer(context).id,
      issueId: issue.id,
      choice: choice.value,
      note: note.value,
    }, key);
    if (context.active()) await context.open('merge', merge.id);
  });
  return element('section', { class: 'paper issue-card' + (issue.resolution ? ' resolved' : ''), id: issue.id },
    element('h2', {}, '归属待判定历史 · ' + issue.day),
    status(issue.reason, 'alert'),
    element('p', { class: 'next-step' }, '下一步：' + issue.nextStep),
    table(['档案', '申请', '活动', '已认定区段', '分钟', '凭证'], [
      [SOURCE_TEXT.old, button(issue.sides.old.claimId, () => context.open('inspect', issue.sides.old.claimId), 'linklike'),
        issue.sides.old.eventTitle, intervals(issue.sides.old.segments), minutes(issue.sides.old.minutes), 'v' + issue.sides.old.version + ' / 证明 v' + issue.sides.old.proofRev],
      [SOURCE_TEXT.new, button(issue.sides.new.claimId, () => context.open('inspect', issue.sides.new.claimId), 'linklike'),
        issue.sides.new.eventTitle, intervals(issue.sides.new.segments), minutes(issue.sides.new.minutes), 'v' + issue.sides.new.version + ' / 证明 v' + issue.sides.new.proofRev],
    ]),
    element('p', { class: 'caption' }, '系统建议的同场并集：'),
    intervals(issue.candidates.union),
    issue.resolution
      ? status('已由 ' + issue.resolution.actor + ' 判定为「' + CHOICE_TEXT[issue.resolution.choice] + '」：' + issue.resolution.note)
      : null,
    bar(field('归属判定方式', choice), field('归属判定说明', note)),
    action.control, output,
  );
}

function confirmPanel(context, workspace) {
  const { merge, plan } = workspace;
  const who = officer(context);
  const notes = element('textarea', { rows: 3, maxlength: 240, placeholder: '确认本次合并的核对结论' });
  const output = element('div', {});
  const blockers = plan.totals.openIssues + plan.stale.length;
  const action = operation(context, '确认合并并办结', output, async key => {
    if (!notes.value.trim()) throw Error('请填写合并确认说明');
    const reply = await context.write('/api/merges/' + merge.id + '/confirm', {
      actor: who.id,
      revision: merge.revision,
      expectedMinutes: plan.totals.adoptedMinutes,
      rows: plan.ledger,
      note: notes.value,
    }, key);
    if (context.active()) await context.open('merge', reply.merge.id);
  });
  if (blockers > 0) action.control.disabled = true;
  return element('section', { class: 'paper confirm-panel', id: 'merge-confirm' },
    element('h2', {}, '有权人员确认合并'),
    element('p', {}, '办理人：' + who.title + '（' + who.role + '）'),
    blockers > 0
      ? status('还有 ' + plan.stale.length + ' 项证明更新需重看、' + plan.totals.openIssues + ' 项归属历史待判定；全部处理后才能确认合并。', 'alert')
      : status('重叠已核减、互不相交区段已保留，归属判定均已记录，可以确认合并。'),
    field('合并确认说明', notes),
    action.control, output,
  );
}

async function mountMonthly(context, id, month, box) {
  const data = await context.request('/api/merges/' + id + '/report?month=' + month);
  if (!context.active() || !box.isConnected) return;
  box.replaceChildren(
    status('现在的实际归属 · ' + month + ' 合并可采用 ' + minutes(data.minutes)),
    ...(data.days.length ? data.days.map(day => element('section', { class: 'paper' },
      element('h3', {}, day.day + ' · ' + minutes(day.minutes)),
      table(['合并区段', '实际归属', '分钟', '原凭证与当时身份'], day.rows.map(row => [
        span(row), row.attribution, minutes(row.minutes),
        element('span', { class: 'badge-row' }, ...row.links.map(link =>
          element('a', { class: 'src-link', href: link.url, download: true },
            link.label + '（' + link.identity.title + '·' + link.identity.unit + '）'))),
      ])))) : [status('该月没有已采用工时')]),
  );
}

function resultView(context, workspace) {
  const { merge } = workspace;
  const result = merge.confirmation;
  const month = select('合并月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const monthly = element('div', { id: 'merge-monthly', 'aria-live': 'polite' });
  month.addEventListener('change', () => mountMonthly(context, merge.id, month.value, monthly)
    .catch(error => monthly.replaceChildren(status(error.message, 'alert'))));
  const resubmitOutput = element('div', {});
  const resubmit = operation(context, '再次提交同一合并', resubmitOutput, async key => {
    const reply = await context.write('/api/merges/' + merge.id + '/confirm', {
      actor: officer(context).id,
      revision: merge.revision,
      expectedMinutes: result.minutes,
      rows: result.ledger,
      note: '再次提交同一次合并，核对幂等',
    }, key);
    if (context.active()) {
      resubmitOutput.replaceChildren(status(reply.alreadyConfirmed
        ? '同一合并已办结：未生成重复记录，生效结果仍为 ' + reply.result.minutes + ' 分钟（' + reply.merge.id + '）。'
        : '提交完成。'));
    }
  });
  mountMonthly(context, merge.id, month.value, monthly).catch(error =>
    monthly.replaceChildren(status(error.message, 'alert')));

  return [
    title('合并档案 ' + merge.id, '旧档与新档已核对办结；旧链接仍可查原凭证及其当时身份。'),
    bar(button('返回档案', () => context.open('home')),
      button('重新进入本合并', () => context.open('merge', merge.id))),
    status(STATUS_TEXT[merge.status] + ' · 确认人 ' + result.confirmedBy + ' · ' + new Date(result.at).toLocaleString('zh-CN')),
    element('div', { class: 'identity-strip' },
      element('span', { class: 'identity-pill old' }, '旧档：' + result.oldIdentity.title + ' · ' + result.oldIdentity.unit),
      element('span', { class: 'merge-arrow', 'aria-hidden': 'true' }, '→'),
      element('span', { class: 'identity-pill new' }, '新档：' + result.newIdentity.title + ' · ' + result.newIdentity.unit)),
    element('div', { class: 'merge-stats' },
      statCard('合并后当前有效总量', minutes(result.minutes), '已消除跨档重叠', 'primary-card'),
      statCard('重叠核减', minutes(result.totals.overlapRemovedMinutes), '同一服务只计一次'),
      statCard('两边原认定合计', minutes(result.totals.rawTotalMinutes),
        '旧 ' + result.totals.rawOldMinutes + ' · 新 ' + result.totals.rawNewMinutes)),
    element('section', { class: 'paper' },
      element('h2', {}, '合并生效区段'),
      ledgerTable(context, result.ledger)),
    element('section', { class: 'paper' },
      element('h2', {}, '月度入口 · 现在的实际归属与可采用工时'),
      field('合并月份', month), monthly),
    element('section', { class: 'paper idempotency' },
      element('h2', {}, '重复提交防护'),
      element('p', { class: 'caption' }, '同一次合并（相同旧档、新档）再次提交时，服务端返回同一份办结结果，不会新增合并或工时记录。'),
      resubmit.control, resubmitOutput),
  ];
}

function proposalView(context, workspace) {
  const { merge, plan } = workspace;
  return [
    title('合并重复档案 ' + merge.id, '逐项核对旧档与新档的签到证明、已认定工时与同日重叠；判定和重看完成后再确认合并。'),
    bar(button('返回档案', () => context.open('home')),
      button('刷新合并拟认', () => context.open('merge', merge.id))),
    status(STATUS_TEXT[merge.status] + ' · 办理人 ' + officer(context).title + '（' + officer(context).role + '） · 核对版本 v' + merge.revision),
    element('div', { class: 'identity-strip' },
      element('span', { class: 'identity-pill old' }, '旧档：' + plan.old.title + ' · ' + plan.old.unit),
      element('span', { class: 'merge-arrow', 'aria-hidden': 'true' }, '⇄'),
      element('span', { class: 'identity-pill new' }, '新档：' + plan.new.title + ' · ' + plan.new.unit)),
    element('div', { class: 'merge-stats' },
      statCard('当前拟采用总量', minutes(plan.totals.adoptedMinutes), '消除重叠并保留互不相交区段', 'primary-card'),
      statCard('两边已认定合计', minutes(plan.totals.rawTotalMinutes),
        '旧档 ' + plan.totals.rawOldMinutes + ' · 新档 ' + plan.totals.rawNewMinutes),
      statCard('重叠已核减', minutes(plan.totals.overlapRemovedMinutes), '相交区段并集去重'),
      statCard('归属待判定', minutes(plan.totals.heldMinutes), plan.totals.openIssues + ' 项历史待有权人员判定',
        plan.totals.openIssues ? 'warn-card' : '')),
    element('section', { class: 'paper' },
      element('h2', {}, '合并拟认区段'),
      element('p', { class: 'caption' }, '每行是按日合并后的半开区间；来源徽章可打开对应原申请与凭证。'),
      ledgerTable(context, plan.ledger)),
    overlapTable(plan.overlapPairs),
    stalePanel(context, plan.stale),
    ...plan.issues.map(issue => issueCard(context, merge, issue)),
    confirmPanel(context, workspace),
  ];
}

async function mountCase(context, id) {
  context.detail.replaceChildren(element('p', { class: 'status' }, '正在读取合并档案…'));
  let workspace;
  try {
    workspace = await context.request('/api/merges/' + id);
  } catch (error) {
    if (context.active()) {
      context.detail.replaceChildren(
        title('合并档案 ' + id), status(error.message, 'alert'),
        bar(button('返回档案', () => context.open('home'))));
    }
    return;
  }
  if (!context.active()) return;
  context.detail.replaceChildren(
    ...(workspace.merge.status === 'confirmed' ? resultView(context, workspace) : proposalView(context, workspace)));
}

async function mountPicker(context) {
  const peopleRows = context.catalog.people.map(item => ({ id: item.id, title: personLabel(item) }));
  const oldSel = select('旧档案', peopleRows);
  const newSel = select('新档案', peopleRows);
  const oldDefault = context.catalog.people.find(item => item.archive === 'old')?.id
    ?? context.catalog.people[0].id;
  const newDefault = context.catalog.people.find(item => item.archive === 'new')?.id
    ?? context.catalog.people.at(-1).id;
  const current = context.catalog.people.find(item => item.id === context.student);
  oldSel.value = current?.archive === 'old' ? current.id : oldDefault;
  newSel.value = current?.archive === 'new' ? current.id : newDefault;
  const listBox = element('div', {});
  const output = element('div', {});
  const action = operation(context, '生成合并拟认', output, async key => {
    const reply = await context.write('/api/merges', {
      actor: officer(context).id,
      oldStudent: oldSel.value,
      newStudent: newSel.value,
      note: '台内发起重复档案合并核对',
    }, key);
    if (context.active()) await context.open('merge', reply.merge.id);
  });
  context.detail.replaceChildren(
    title('合并重复档案', '学生转入新院系后，旧档与新档可能各有签到证明和已认定工时。合并按日消除重叠、保留互不相交的有效区段；归属不明的历史交由学籍合并核验员判定。'),
    bar(button('返回档案', () => context.open('home'))),
    element('section', { class: 'paper' },
      bar(field('旧档案（转入前）', oldSel), field('新档案（转入后）', newSel)),
      action.control, output),
    element('section', { class: 'paper' },
      element('h2', {}, '已有合并'), listBox),
  );
  try {
    const rows = await context.request('/api/merges');
    if (!context.active() || !listBox.isConnected) return;
    listBox.replaceChildren(rows.length
      ? element('div', { class: 'badge-row' }, ...rows.map(row =>
          button(row.id + ' · ' + STATUS_TEXT[row.status] + (row.minutes == null ? '' : ' · ' + row.minutes + ' 分钟'),
            () => context.open('merge', row.id), 'src-badge')))
      : status('还没有合并记录，选择两份档案后生成合并拟认。'));
  } catch (error) {
    if (context.active()) listBox.replaceChildren(status(error.message, 'alert'));
  }
}

async function render(context) {
  if (context.input && /^M[1-9]\d*$/.test(context.input)) return mountCase(context, context.input);
  return mountPicker(context);
}

var merge = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render
});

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

var compare = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount
});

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

var dayView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mountDay: mountDay
});
