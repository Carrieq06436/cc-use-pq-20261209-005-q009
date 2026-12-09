import { count, compress } from './allocate.js';
import { historyOf } from './evidence.js';
import { HoursError, mergeOfficers, missing, person, shift } from './rules.js';

export const MERGE_OPEN = 'open';
export const MERGE_CONFIRMED = 'confirmed';
export const MERGE_CHOICES = ['union', 'old', 'new', 'exclude'];

export function allowMergeActor(actor) {
  if (!mergeOfficers.some(item => item.id === actor)) {
    throw new HoursError(403, 'merge-officer', '档案合并须由学籍档案合并核验员办理');
  }
  return actor;
}

export function requireMerge(state, id) {
  const merge = state.merges?.find(item => item.id === id);
  if (!merge) throw missing('merge', '合并档案不存在');
  return merge;
}

export function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function intersectRows(left, right) {
  const found = [];
  for (const a of left) {
    for (const b of right) {
      const start = Math.max(a.start, b.start);
      const end = Math.min(a.end, b.end);
      if (start < end) found.push({ start, end });
    }
  }
  return compress(found);
}

function sourceRef(item) {
  const who = person(item.student);
  return {
    source: item.source,
    student: item.student,
    title: who.title,
    unit: who.unit ?? '',
    claimId: item.claimId,
    version: item.version,
    proofRev: item.proofRev,
    officer: item.officer,
  };
}

function effectiveItems(state, student, source) {
  return state.claims.filter(claim => claim.student === student).flatMap(claim => {
    const decision = claim.decisions.at(-1);
    if (!decision || decision.status !== 'accepted') return [];
    const event = shift(claim.event);
    const current = historyOf(state, student, claim.event).at(-1) ?? decision.proof;
    return [{
      key: source + ':' + claim.id,
      source,
      student,
      claimId: claim.id,
      event: {
        id: event.id, title: event.title, office: event.office,
        day: event.day, start: event.start, end: event.end,
      },
      version: decision.version,
      segments: decision.segments.map(row => ({ start: row.start, end: row.end })),
      minutes: decision.minutes,
      officer: decision.officer,
      note: decision.note,
      proofRev: decision.proof.rev,
      proof: decision.proof,
      ticket: decision.proof.ticket ?? null,
      currentProofRev: current.rev,
      currentProof: current,
      stale: decision.proof.rev !== current.rev,
    }];
  });
}

function buildLedger(tags) {
  const byDay = new Map();
  for (const tag of tags) {
    if (!byDay.has(tag.day)) byDay.set(tag.day, []);
    byDay.get(tag.day).push(tag);
  }
  const rows = [];
  for (const [day, dayTags] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const ordered = dayTags.slice().sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const tag of ordered) {
      const last = merged.at(-1);
      if (last && last.end >= tag.start) {
        last.end = Math.max(last.end, tag.end);
        if (!last.sources.some(ref => ref.claimId === tag.ref.claimId && ref.version === tag.ref.version)) {
          last.sources.push(tag.ref);
        }
        if (tag.issueId && !last.issueIds.includes(tag.issueId)) last.issueIds.push(tag.issueId);
      } else {
        merged.push({
          day, start: tag.start, end: tag.end,
          sources: [tag.ref], issueIds: tag.issueId ? [tag.issueId] : [],
        });
      }
    }
    for (const row of merged) {
      row.minutes = row.end - row.start;
      rows.push(row);
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
}

function choiceContribution(issue, pair, choice) {
  if (choice === 'union') return [pair.old, pair.new];
  if (choice === 'old') return [pair.old];
  if (choice === 'new') return [pair.new];
  return [];
}

export function derivePlan(state, merge) {
  const oldWho = person(merge.oldStudent);
  const newWho = person(merge.newStudent);
  const oldItems = effectiveItems(state, merge.oldStudent, 'old');
  const newItems = effectiveItems(state, merge.newStudent, 'new');
  const items = [...oldItems, ...newItems];

  const dayIndex = new Map();
  for (const item of items) {
    if (!dayIndex.has(item.event.day)) {
      dayIndex.set(item.event.day, { day: item.event.day, old: [], new: [] });
    }
    dayIndex.get(item.event.day)[item.source].push(item);
  }

  const overlapPairs = [];
  const issues = [];
  const pairs = new Map();
  const issueKeys = new Set();

  for (const day of [...dayIndex.values()].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const old of day.old) {
      for (const next of day.new) {
        const overlap = intersectRows(old.segments, next.segments);
        const sharedTicket = Boolean(old.ticket && old.ticket === next.ticket);
        if (sharedTicket) {
          const id = 'attr-' + old.claimId + '-' + next.claimId;
          const resolution = merge.resolutions?.[id] ?? null;
          const issue = {
            id,
            kind: 'attribution',
            day: day.day,
            ticket: old.ticket,
            reason: '同一张签到凭证编号 ' + old.ticket + ' 同时出现在旧档与新档的正式认定中，两边登记的服务区段不一致，系统无法直接确认这段历史应归属哪份档案。',
            nextStep: '请学籍档案合并核验员核对纸质签到表（凭证 ' + old.ticket + '）及两位主管的核验记录，选择按同场时间并集采用、归属旧档、归属新档或不予采用；判定前相关区段不计入合并总量。',
            sides: {
              old: { claimId: old.claimId, eventId: old.event.id, eventTitle: old.event.title,
                segments: old.segments, minutes: old.minutes, version: old.version, proofRev: old.proofRev, officer: old.officer },
              new: { claimId: next.claimId, eventId: next.event.id, eventTitle: next.event.title,
                segments: next.segments, minutes: next.minutes, version: next.version, proofRev: next.proofRev, officer: next.officer },
            },
            candidates: {
              old: old.segments,
              new: next.segments,
              union: compress([...old.segments, ...next.segments]),
              overlap,
            },
            resolution,
          };
          issues.push(issue);
          pairs.set(id, { old, new: next });
          // 归属事项涉及的区段统一由判定结果决定，基础并集不再自动收录
          issueKeys.add(old.key);
          issueKeys.add(next.key);
        } else if (overlap.length) {
          overlapPairs.push({
            id: 'ov-' + old.claimId + '-' + next.claimId,
            day: day.day,
            old: { claimId: old.claimId, eventTitle: old.event.title, segments: old.segments, minutes: old.minutes },
            new: { claimId: next.claimId, eventTitle: next.event.title, segments: next.segments, minutes: next.minutes },
            regions: overlap,
            removedMinutes: count(overlap),
          });
        }
      }
    }
  }

  const tags = [];
  const pushItemTags = item => {
    for (const segment of item.segments) {
      tags.push({ day: item.event.day, start: segment.start, end: segment.end, ref: sourceRef(item) });
    }
  };
  for (const item of items) {
    if (!issueKeys.has(item.key)) pushItemTags(item);
  }
  let resolutionDroppedMinutes = 0;
  for (const issue of issues) {
    if (!issue.resolution) continue;
    const pair = pairs.get(issue.id);
    const contributed = choiceContribution(issue, pair, issue.resolution.choice);
    const contributedKeys = new Set(contributed.map(item => item.key));
    for (const side of [pair.old, pair.new]) {
      if (!contributedKeys.has(side.key)) resolutionDroppedMinutes += side.minutes;
    }
    for (const item of contributed) {
      for (const segment of item.segments) {
        tags.push({ day: item.event.day, start: segment.start, end: segment.end,
          ref: sourceRef(item), issueId: issue.id });
      }
    }
  }

  const ledger = buildLedger(tags);
  const taggedMinutes = tags.reduce((sum, tag) => sum + tag.end - tag.start, 0);
  const adoptedMinutes = count(ledger);
  const rawOldMinutes = count(oldItems.flatMap(item => item.segments));
  const rawNewMinutes = count(newItems.flatMap(item => item.segments));
  const heldMinutes = issues
    .filter(issue => !issue.resolution)
    .reduce((sum, issue) => sum + issue.sides.old.minutes + issue.sides.new.minutes, 0);
  const byMonth = {};
  for (const row of ledger) {
    const month = row.day.slice(0, 7);
    byMonth[month] = (byMonth[month] ?? 0) + row.minutes;
  }
  const stale = items.filter(item => item.stale).map(item => ({
    key: item.key,
    source: item.source,
    claimId: item.claimId,
    student: item.student,
    event: item.event,
    version: item.version,
    proofRev: item.proofRev,
    currentProofRev: item.currentProofRev,
    segments: item.segments,
    before: { rev: item.proof.rev, start: item.proof.start, end: item.proof.end, note: item.proof.note },
    after: { rev: item.currentProof.rev, start: item.currentProof.start, end: item.currentProof.end, note: item.currentProof.note },
    nextStep: '请在原申请 ' + item.claimId + ' 中按新版证明重新核验并确认，再返回刷新合并拟认；重看后只有新凭证的区段进入合并。',
  }));

  return {
    old: { id: oldWho.id, title: oldWho.title, unit: oldWho.unit ?? '', archive: oldWho.archive ?? 'old' },
    new: { id: newWho.id, title: newWho.title, unit: newWho.unit ?? '', archive: newWho.archive ?? 'new' },
    items: items.map(item => ({
      key: item.key, source: item.source, claimId: item.claimId, student: item.student,
      event: item.event, version: item.version, proofRev: item.proofRev, currentProofRev: item.currentProofRev,
      stale: item.stale, minutes: item.minutes, segments: item.segments, officer: item.officer,
    })),
    ledger,
    overlapPairs,
    issues,
    stale,
    totals: {
      rawOldMinutes,
      rawNewMinutes,
      rawTotalMinutes: rawOldMinutes + rawNewMinutes,
      taggedMinutes,
      adoptedMinutes,
      overlapRemovedMinutes: taggedMinutes - adoptedMinutes,
      heldMinutes,
      resolutionDroppedMinutes,
      openIssues: issues.filter(issue => !issue.resolution).length,
      staleCount: stale.length,
      byMonth,
    },
  };
}

export function attributionLabel(row) {
  if (row.issueIds?.length) return '归属判定采用';
  const sources = new Set(row.sources.map(ref => ref.source));
  if (sources.size > 1) return '旧档与新档重叠核减';
  return row.sources[0]?.source === 'old' ? '仅旧档有效区段' : '仅新档有效区段';
}

export function mergeMonthlyReport(merge, month) {
  if (merge.status !== MERGE_CONFIRMED || !merge.confirmation) {
    throw new HoursError(409, 'merge-open', '合并尚未办结，没有生效的合并月度归属');
  }
  const ledger = merge.confirmation.ledger;
  const daysMap = new Map();
  for (const row of ledger) {
    if (!row.day.startsWith(month)) continue;
    if (!daysMap.has(row.day)) daysMap.set(row.day, []);
    daysMap.get(row.day).push(row);
  }
  const days = [...daysMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, rows]) => ({
    day,
    minutes: count(rows),
    rows: rows.map(row => ({
      day,
      start: row.start,
      end: row.end,
      minutes: row.minutes,
      attribution: attributionLabel(row),
      issueIds: row.issueIds ?? [],
      links: row.sources.map(ref => ({
        label: (ref.source === 'old' ? '旧档 ' : '新档 ') + ref.claimId + ' v' + ref.version,
        url: '/api/claims/' + ref.claimId + '/certificate?version=' + ref.version,
        identity: { id: ref.student, title: ref.title, unit: ref.unit },
      })),
    })),
  }));
  return {
    id: merge.id,
    month,
    status: merge.status,
    oldIdentity: merge.confirmation.oldIdentity,
    newIdentity: merge.confirmation.newIdentity,
    confirmedBy: merge.confirmation.confirmedBy,
    confirmedAt: merge.confirmation.at,
    minutes: days.reduce((sum, day) => sum + day.minutes, 0),
    days,
  };
}
