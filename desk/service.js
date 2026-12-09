import { compareClaim } from '../hours/comparison.js';
import { explainDay, organizationReport } from '../hours/reconcile.js';
import { offices, office, people, person, shift, shifts, interval,
  words, conflict, forbidden, invalid, missing, integer, period, mergeOfficers } from '../hours/rules.js';
import { proofOf, historyOf, recordProof, shareOf, submission } from '../hours/evidence.js';
import { quote, totalOf } from '../hours/allocate.js';
import { allowMergeActor, derivePlan, mergeMonthlyReport, requireMerge, stableStringify } from '../hours/merge.js';

function claimOf(data, id) {
  const claim = data.claims.find(item => item.id === id);
  if (!claim) throw missing('claim', '申请不存在');
  return claim;
}

function allow(event, actor) {
  if (office(event.office).officer !== actor) throw forbidden();
}

function line(data, claim) {
  const current = claim.decisions.at(-1);
  const proof = proofOf(data, claim.student, claim.event);
  return { id: claim.id, student: claim.student, event: shift(claim.event),
    status: current?.status ?? 'pending', minutes: current?.minutes ?? 0,
    version: current?.version ?? 0, proofRev: proof.rev,
    needsReview: Boolean(current && current.proof.rev !== proof.rev) };
}

export class HoursDesk {
  constructor(vault, clock = () => new Date()) {
    this.vault = vault;
    this.clock = clock;
  }

  catalog() {
    return structuredClone({ people, shifts, offices, mergeOfficers });
  }

  home(student) {
    person(student);
    return this.vault.read(state => ({ seq: state.seq,
      claims: state.claims.filter(claim => claim.student === student).map(claim => line(state, claim)),
      summary: totalOf(state, student, '2026-11'),
      merges: state.merges
        .filter(merge => merge.oldStudent === student || merge.newStudent === student)
        .map(merge => ({ id: merge.id, status: merge.status,
          other: merge.oldStudent === student ? merge.newStudent : merge.oldStudent,
          minutes: merge.confirmation?.minutes ?? null })),
    }));
  }

  proof(student, event) {
    return this.vault.read(state => historyOf(state, student, event).slice().reverse());
  }

  intake(actor, body) {
    const fields = submission(body);
    allow(shift(fields.event), actor);
    return this.vault.post(actor, body.request, ['proof', fields], state => recordProof(state, fields));
  }

  apply(student, body) {
    const who = person(student);
    const event = shift(body.event);
    const fields = { student: who.id, event: event.id, ...interval(body, event), note: words(body.note) };
    return this.vault.post(student, body.request, ['claim', fields], state => {
      shareOf(proofOf(state, student, event.id), fields);
      const existing = state.claims.find(item => item.student === student && item.event === event.id);
      if (existing) throw conflict('duplicate-claim', '已有该场活动的申请', { id: existing.id });
      const claim = { id: 'H' + state.next++, ...fields, created: this.clock().toISOString(), decisions: [] };
      state.claims.push(claim);
      return { claim: line(state, claim) };
    });
  }

  inspect(id) {
    return this.vault.read(state => {
      const claim = claimOf(state, id);
      const proof = proofOf(state, claim.student, claim.event);
      const start = Math.max(proof.start, claim.start);
      const end = Math.min(proof.end, claim.end);
      const candidate = end > start ? quote(state, claim, { start, end }) : { segments: [], blockers: [], minutes: 0 };
      return { ...line(state, claim), created: claim.created, note: claim.note,
        requested: { start: claim.start, end: claim.end },
        proof, candidate, history: claim.decisions.slice().reverse(), seq: state.seq };
    });
  }

  confirm(id, actor, body) {
    const { status } = body;
    if (!['accepted', 'rejected', 'withdrawn'].includes(status)) throw invalid('status', '请选择认定结果');
    const version = integer(body.version, 0);
    const proofRev = integer(body.proofRev, 1);
    const expectedMinutes = integer(body.expectedMinutes, 0, 1440);
    if (!Array.isArray(body.segments) || body.segments.length > 70) {
      throw invalid('segments', '须提交已核对的工时区段');
    }
    const segments = body.segments.map(row => ({ start: integer(row?.start, 0, 1440), end: integer(row?.end, 0, 1440) }));
    const note = words(body.note);
    return this.vault.post(actor, body.request, [id, status, version, proofRev, expectedMinutes, segments, note], state => {
      const claim = claimOf(state, id);
      const event = shift(claim.event);
      allow(event, actor);
      const previous = claim.decisions.at(-1);
      const actual = previous?.version ?? 0;
      if (version !== actual) throw conflict('claim-moved', '核验已变化，请重新读取', { version: actual });
      const proof = proofOf(state, claim.student, claim.event);
      if (proofRev !== proof.rev) throw conflict('proof-moved', '出勤证明已更正，请重新核验', { proofRev: proof.rev });
      if (status === 'withdrawn' && previous?.status !== 'accepted') {
        throw conflict('withdraw-state', '只有已认定的工时可撤回');
      }
      if (status === 'accepted' && previous?.status === 'accepted' && previous.proof.rev === proof.rev) {
        throw conflict('same-proof', '此证据已认定，无需再次核验');
      }
      const earned = status === 'accepted' ? quote(state, claim, shareOf(proof, claim))
        : { segments: [], minutes: 0, blockers: [] };
      if (status === 'accepted' && earned.minutes === 0) throw conflict('overlap', '当前区间没有可计入的工时', earned.blockers);
      if (earned.minutes !== expectedMinutes || JSON.stringify(earned.segments) !== JSON.stringify(segments)) {
        throw conflict('allocation-moved', '可认定工时有变化，请重新查看', { minutes: earned.minutes });
      }
      const certificate = { version: version + 1, status, ...earned, officer: actor, note, proof,
        timestamp: this.clock().toISOString() };
      claim.decisions.push(certificate);
      return { claim: line(state, claim), certificate };
    });
  }

  compare(id, left, right) {
    return this.vault.read(state => compareClaim(claimOf(state, id), left, right));
  }

  certificate(id, version) {
    return this.vault.read(state => {
      const claim = claimOf(state, id);
      const selected = claim.decisions.find(decision => decision.version === version);
      if (!selected) throw missing('certificate', '没有此版本的工时凭证');
      return { schema: 1, claim: id, student: person(claim.student), event: shift(claim.event),
        requested: { start: claim.start, end: claim.end }, decision: selected };
    });
  }

  day(student, day) {
    person(student);
    if (!shifts.some(event => event.day === day)) throw missing('day', '该日期没有服务安排');
    return this.vault.read(state => explainDay(state, student, day));
  }

  organization(group, month) {
    office(group);
    period(month);
    return this.vault.read(state => organizationReport(state, group, month));
  }

  report(student, month) {
    person(student);
    period(month);
    return this.vault.read(state => totalOf(state, student, month));
  }

  listMerges(student = '') {
    if (student) person(student);
    return this.vault.read(state => state.merges
      .filter(merge => !student || merge.oldStudent === student || merge.newStudent === student)
      .map(merge => ({ id: merge.id, oldStudent: merge.oldStudent, newStudent: merge.newStudent,
        status: merge.status, revision: merge.revision,
        minutes: merge.confirmation?.minutes ?? null, createdAt: merge.createdAt,
        confirmedAt: merge.confirmedAt ?? null })));
  }

  merge(id) {
    return this.vault.read(state => {
      const merge = requireMerge(state, id);
      return { merge: structuredClone(merge), plan: derivePlan(state, merge) };
    });
  }

  mergeReport(id, month) {
    period(month);
    return this.vault.read(state => mergeMonthlyReport(requireMerge(state, id), month));
  }

  createMerge(actor, body) {
    allowMergeActor(actor);
    const oldStudent = person(body.oldStudent).id;
    const newStudent = person(body.newStudent).id;
    if (oldStudent === newStudent) throw invalid('merge-pair', '旧档与新档必须是两份不同档案');
    const note = body.note === undefined || body.note === null || body.note === ''
      ? '台内发起重复档案合并核对' : words(body.note);
    return this.vault.post(actor, body.request,
      ['merge-create', oldStudent, newStudent, note], state => {
        const existing = state.merges.find(merge => merge.oldStudent === oldStudent && merge.newStudent === newStudent);
        if (existing) {
          return { merge: existing, plan: derivePlan(state, existing), created: false };
        }
        const merge = { id: 'M' + state.mergeNext++, oldStudent, newStudent, status: 'open',
          revision: 1, createdBy: actor, createdAt: this.clock().toISOString(), note,
          resolutions: {}, confirmation: null };
        state.merges.push(merge);
        return { merge, plan: derivePlan(state, merge), created: true };
      });
  }

  resolveMergeIssue(id, actor, body) {
    allowMergeActor(actor);
    const choice = body.choice;
    if (!['union', 'old', 'new', 'exclude'].includes(choice)) {
      throw invalid('choice', '请选择归属判定方式');
    }
    const issueId = typeof body.issueId === 'string' && /^attr-H[1-9]\d*-H[1-9]\d*$/.test(body.issueId)
      ? body.issueId : invalid('merge-issue', '归属待判定事项编号无效');
    const note = words(body.note);
    return this.vault.post(actor, body.request,
      ['merge-resolve', id, issueId, choice, note], state => {
        const merge = requireMerge(state, id);
        if (merge.status !== 'open') throw conflict('merge-closed', '合并已办结，归属判定不能再修改');
        const plan = derivePlan(state, merge);
        const issue = plan.issues.find(item => item.id === issueId);
        if (!issue) throw missing('merge-issue', '没有这项归属待判定历史');
        merge.resolutions[issueId] = { choice, note, actor, at: this.clock().toISOString() };
        merge.revision += 1;
        return { merge, plan: derivePlan(state, merge) };
      });
  }

  confirmMerge(id, actor, body) {
    allowMergeActor(actor);
    const revision = integer(body.version ?? body.revision, 1);
    const expectedMinutes = integer(body.expectedMinutes, 0);
    if (!Array.isArray(body.rows) || body.rows.length > 80) {
      throw invalid('rows', '须提交合并拟认的生效区段');
    }
    const rows = body.rows.map(row => ({
      day: typeof row?.day === 'string' ? row.day : invalid('rows', '区段日期无效'),
      start: integer(row?.start, 0, 1440),
      end: integer(row?.end, 0, 1440),
      minutes: integer(row?.minutes, 0, 1440),
      sources: Array.isArray(row?.sources) ? row.sources : invalid('rows', '区段归属无效'),
      issueIds: Array.isArray(row?.issueIds) ? row.issueIds : [],
    }));
    const note = words(body.note);
    return this.vault.post(actor, body.request,
      ['merge-confirm', id, revision, expectedMinutes, rows, note], state => {
        const merge = requireMerge(state, id);
        if (merge.status === 'confirmed') {
          return { merge, plan: derivePlan(state, merge), result: merge.confirmation, alreadyConfirmed: true };
        }
        if (merge.revision !== revision) {
          throw conflict('merge-moved', '合并拟认已变化，请重新读取后再确认', { revision: merge.revision });
        }
        const plan = derivePlan(state, merge);
        const openIssues = plan.issues.filter(issue => !issue.resolution);
        if (openIssues.length) {
          throw conflict('merge-unresolved', '还有不能直接确认归属的历史，须先由有权人员判定',
            { issues: openIssues.map(issue => ({ id: issue.id, reason: issue.reason, nextStep: issue.nextStep })) });
        }
        if (plan.stale.length) {
          throw conflict('merge-proof-moved', '合并拟认依据的证明有更新，须分清并重看相关部分后再确认',
            { stale: plan.stale.map(item => ({ claimId: item.claimId, proofRev: item.proofRev,
              currentProofRev: item.currentProofRev, segments: item.segments })) });
        }
        if (expectedMinutes !== plan.totals.adoptedMinutes ||
          stableStringify(rows) !== stableStringify(plan.ledger)) {
          throw conflict('merge-moved', '合并拟认的可采用区段已变化，请刷新核对后重新确认',
            { minutes: plan.totals.adoptedMinutes });
        }
        const confirmation = {
          version: merge.revision + 1,
          status: 'confirmed',
          confirmedBy: actor,
          at: this.clock().toISOString(),
          note,
          oldStudent: merge.oldStudent,
          newStudent: merge.newStudent,
          oldIdentity: structuredClone(person(merge.oldStudent)),
          newIdentity: structuredClone(person(merge.newStudent)),
          ledger: plan.ledger,
          minutes: plan.totals.adoptedMinutes,
          totals: plan.totals,
          overlapPairs: plan.overlapPairs,
          resolutions: plan.issues.map(issue => ({ id: issue.id, ...issue.resolution })),
        };
        merge.confirmation = confirmation;
        merge.status = 'confirmed';
        merge.confirmedAt = confirmation.at;
        merge.revision = confirmation.version;
        return { merge, plan, result: confirmation };
      });
  }
}
