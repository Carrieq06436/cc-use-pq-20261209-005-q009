import { e as element, t as title, d as status, a as bar, b as button, s as select, o as operation, f as field, m as minutes, g as table, c as span, i as intervals } from './forms-62272f12.js';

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

export { render };
