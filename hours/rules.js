export const offices = [
  { id: 'library', title: '图书馆服务组', officer: 'qin' },
  { id: 'community', title: '社区联络组', officer: 'tang' },
];
export const mergeOfficers = [
  { id: 'lu', title: '陆衡', role: '学籍档案合并核验员' },
];
export const people = [
  { id: 'jia', title: '林嘉' },
  { id: 'mao', title: '沈茂' },
  { id: 'linold', title: '林知夏', unit: '旧院系 · 图书资料系', archive: 'old' },
  { id: 'linnew', title: '林知夏', unit: '新院系 · 社区发展学院', archive: 'new' },
];
const oneOffShifts = [
  { id: 'shelf', title: '图书整理', office: 'library', day: '2026-11-20', start: 540, end: 780 },
  { id: 'help', title: '社区导览', office: 'community', day: '2026-11-20', start: 600, end: 900 },
  { id: 'reading', title: '阅览室协助', office: 'library', day: '2026-11-21', start: 510, end: 750 },
  { id: 'exhibit', title: '校园导览', office: 'community', day: '2026-11-21', start: 540, end: 780 },
  { id: 'open-day', title: '校友返校开放日', office: 'community', day: '2026-11-23', start: 480, end: 1020 },
  { id: 'late-event', title: '交流活动夜场', office: 'community', day: '2026-11-30', start: 1260, end: 1440 },
  { id: 'early-event', title: '交流活动收尾', office: 'community', day: '2026-12-01', start: 0, end: 120 },
];

function campusCalendar() {
  const starts = [570, 750, 900];
  const shifts = [];
  for (const [index, group] of offices.entries()) {
    for (let day = 1; day <= 12; day++) {
      const date = '2026-12-' + String(day).padStart(2, '0');
      for (const [period, start] of starts.entries()) {
        shifts.push({
          id: group.id + '-dec-' + day + '-' + (period + 1),
          title: (index === 0 ? '阅览空间整理' : '校园访客引导') + ' · 第 ' + (period + 1) + ' 场',
          office: group.id,
          day: date,
          start,
          end: start + 75,
        });
      }
    }
  }
  return shifts;
}

export const shifts = [...oneOffShifts, ...campusCalendar()];

export class HoursError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const invalid = (code, message) => new HoursError(400, code, message);
export const missing = (code, message) => new HoursError(404, code, message);
export const conflict = (code, message, details) => new HoursError(409, code, message, details);
export const forbidden = () => new HoursError(403, 'officer', '该项目须由主管组织审核');

function lookup(list, id, code, label) {
  const value = list.find(item => item.id === id);
  if (!value) throw missing(code, label + '不存在');
  return value;
}

export const person = id => lookup(people, id, 'person', '志愿者');
export const shift = id => lookup(shifts, id, 'shift', '项目');
export const office = id => lookup(offices, id, 'office', '组织');
export const mergeOfficer = id => lookup(mergeOfficers, id, 'merge-officer', '档案合并核验员');

export function ticket(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^[A-Z0-9][A-Z0-9-]{3,23}$/.test(value.trim())) {
    throw invalid('ticket', '签到凭证编号须为 4–24 位大写字母、数字或连字符');
  }
  return value.trim();
}

export function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalid('number', '须填写有效整数');
  }
  return value;
}

export function words(value, max = 240) {
  const current = typeof value === 'string' ? value.trim() : '';
  if (!current || current.length > max) throw invalid('note', '须填写 1–' + max + ' 字的说明');
  return current;
}

export function formKey(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9-]{8,72}$/.test(value)) {
    throw invalid('request', '操作编号无效');
  }
  return value;
}

export function interval(input, event) {
  const start = integer(input?.start, event.start, event.end);
  const end = integer(input?.end, event.start, event.end);
  if (start >= end) throw invalid('interval', '结束分钟须在开始之后');
  return { start, end };
}

export function period(value) {
  if (typeof value !== 'string' || !/^2026-1[12]$/.test(value)) {
    throw invalid('period', '请选择 2026 年 11 月或 12 月');
  }
  return value;
}
