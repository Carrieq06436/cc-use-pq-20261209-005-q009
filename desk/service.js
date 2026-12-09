import { compareClaim } from '../hours/comparison.js';
import { explainDay, organizationReport } from '../hours/reconcile.js';
import { offices, office, people, person, shift, shifts, interval,
  words, conflict, forbidden, invalid, missing, integer, period } from '../hours/rules.js';
import { proofOf, historyOf, recordProof, shareOf, submission } from '../hours/evidence.js';
import { quote, totalOf } from '../hours/allocate.js';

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
    return structuredClone({ people, shifts, offices });
  }

  home(student) {
    person(student);
    return this.vault.read(state => ({ seq: state.seq,
      claims: state.claims.filter(claim => claim.student === student).map(claim => line(state, claim)),
      summary: totalOf(state, student, '2026-11'),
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
}
