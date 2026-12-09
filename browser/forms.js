export function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(item => item != null));
  return node;
}

export const button = (title, handler, className) =>
  element('button', { type: 'button', onclick: handler, class: className }, title);
export const field = (title, input) => element('label', { class: 'field' }, element('span', {}, title), input);
export const status = (message, role = 'status') => element('p', { class: 'status', role }, message);
export const bar = (...items) => element('div', { class: 'buttons' }, items);
export const time = point => String(Math.floor(point / 60)).padStart(2, '0') + ':' + String(point % 60).padStart(2, '0');
export const span = range => time(range.start) + '–' + time(range.end);
export const minutes = count => count + ' 分钟';

export function select(name, rows) {
  return element('select', { 'aria-label': name },
    rows.map(item => element('option', { value: item.id }, item.title)));
}

export function title(name, explanation) {
  return element('header', { class: 'intro' },
    element('h1', {}, name), explanation ? element('p', {}, explanation) : null);
}

export function table(columns, rows) {
  return element('div', { class: 'tablebox' },
    element('table', {},
      element('thead', {}, element('tr', {}, columns.map(value => element('th', { scope: 'col' }, value)))),
      element('tbody', {}, rows.map(row => element('tr', {}, row.map(value => element('td', {}, value)))))));
}

export function operation(context, caption, output, dispatch) {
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

export function intervals(rows) {
  return rows.length
    ? element('ul', { class: 'ranges' }, rows.map(row => element('li', {}, span(row))))
    : status('没有认定区段');
}
