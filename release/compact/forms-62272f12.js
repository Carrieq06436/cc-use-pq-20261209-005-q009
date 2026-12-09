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

export { bar as a, button as b, span as c, status as d, element as e, field as f, table as g, time as h, intervals as i, minutes as m, operation as o, select as s, title as t };
