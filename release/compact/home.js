const selection = JSON.parse(document.querySelector('#initial').textContent);
const summary = document.querySelector('#summary');
const detail = document.querySelector('#detail');
const feedback = document.querySelector('#feedback');
const list = {
  submit: () => import('./submit-d5da1188.js'),
  inspect: () => import('./inspect-1e046f53.js'),
  report: () => import('./report-a790ecd6.js'),
  office: () => import('./office-view-98a5e9ca.js'),
  merge: () => import('./merge-74c72f43.js'),
};
const states = { pending: '待核验', accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };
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
    for (const value of [row.event.title, row.event.day, states[row.status], row.minutes + ' 分钟',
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
