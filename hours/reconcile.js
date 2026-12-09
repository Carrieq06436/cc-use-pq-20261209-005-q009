import { approvedOf, count, remaining } from './allocate.js';
import { historyOf } from './evidence.js';
import { shift, shifts, office } from './rules.js';

function label(day, occupied, claims) {
  const windows = occupied.flatMap(decision => decision.segments.map(segment => ({
    ...segment, owner: decision.id,
  }))).sort((left, right) => left.start - right.start || left.end - right.end);
  const references = claims.map(claim => {
    const event = shift(claim.event);
    const current = claim.decisions.at(-1);
    return {
      id: claim.id, title: event.title, start: claim.start, end: claim.end,
      decision: current?.status ?? 'pending', version: current?.version ?? null,
    };
  });
  return { day, windows, references, activeMinutes: count(windows) };
}

export function explainDay(state, student, day) {
  const decisions = approvedOf(state, student, day);
  const claims = state.claims.filter(claim => claim.student === student && shift(claim.event).day === day);
  const data = label(day, decisions, claims);
  const officeMinutes = {};
  for (const claim of claims) {
    const event = shift(claim.event);
    const current = decisions.find(decision => decision.id === claim.id);
    if (current) officeMinutes[event.office] = (officeMinutes[event.office] ?? 0) + current.minutes;
  }
  const used = data.windows;
  const offers = shifts.filter(event => event.day === day).map(event => {
    const history = historyOf(state, student, event.id);
    const proof = history.at(-1);
    const unallocated = proof ? remaining(proof, used) : [];
    return { event: event.id, title: event.title, proofRev: proof?.rev ?? null,
      unallocated, minutes: count(unallocated) };
  });
  return { ...data, student, officeMinutes, offers };
}

export function organizationReport(state, group, month) {
  const team = office(group);
  const collection = state.claims.filter(claim => {
    const event = shift(claim.event);
    return event.office === team.id && event.day.startsWith(month);
  });
  const entries = collection.map(claim => {
    const versions = historyOf(state, claim.student, claim.event);
    const proof = versions.at(-1);
    const decision = claim.decisions.at(-1);
    const event = shift(claim.event);
    return {
      id: claim.id,
      day: event.day,
      event: event.title,
      student: claim.student,
      reviewed: decision?.version ?? null,
      outcome: decision?.status ?? 'pending',
      evidenceVersion: proof.rev,
      awaitingCorrection: Boolean(decision && decision.proof.rev < proof.rev),
      minutes: decision?.minutes ?? 0,
    };
  });
  entries.sort((a, b) => a.day.localeCompare(b.day) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  return {
    team,
    month,
    entries,
    pending: entries.filter(row => row.outcome === 'pending').length,
    toReconcile: entries.filter(row => row.awaitingCorrection).length,
    minutes: entries.reduce((sum, row) => sum + row.minutes, 0),
  };
}

export function auditTsv(report) {
  const caption = ['申请', '服务日期', '活动', '志愿者', '最近核验', '当前证明', '工时分钟'];
  const lines = report.entries.map(row => [row.id, row.day, row.event, row.student,
    row.reviewed ?? '待核验', row.evidenceVersion, row.minutes]);
  return [caption, ...lines].map(record => record.join('\t')).join('\n') + '\n';
}
