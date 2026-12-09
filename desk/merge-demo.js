import { randomUUID } from 'node:crypto';

/**
 * 合成身份：林知夏。
 * linold  —— 旧院系 · 图书资料系（转入前档案，主管 qin/tang 按项目核验）
 * linnew  —— 新院系 · 社区发展学院（转入后档案）
 *
 * 台账设计（均为 2026-11）：
 *  11-20 shelf(旧) [540,690] 与 help(新) [630,780] 同一场日期服务两边都计过，
 *      跨档重叠 [630,690]=60 分钟，并集 [540,780]=240，自动核减。
 *  11-21 reading(旧) [510,600] 与 exhibit(新) [660,750] 互不相交，两边保留。
 *  11-23 open-day 两边使用同一张签到凭证 VCH-1123-07 但区段不一致，
 *      属于不能直接确认归属的历史，须合并核验员判定。
 * reading 旧档证明在核对期间可被更正为 v2（540–660），用于验证“哪部分需要重看”。
 */
export function seedMergeScenario(desk) {
  if (desk.home('linold').claims.length > 0) {
    return { seeded: false, ids: null };
  }
  const request = () => 'merge-seed-' + randomUUID();
  const ids = {};

  const proof = (actor, student, event, rev, start, end, note, ticket) =>
    desk.intake(actor, {
      request: request(), actor, student, event, rev, start, end, note,
      ...(ticket ? { ticket } : {}),
    });

  const apply = (student, event, start, end, note) =>
    desk.apply(student, { request: request(), event, start, end, note });

  const approve = (claimId, actor, note) => {
    const base = desk.inspect(claimId);
    return desk.confirm(claimId, actor, {
      request: request(), actor, status: 'accepted',
      version: base.version, proofRev: base.proof.rev,
      expectedMinutes: base.candidate.minutes,
      segments: base.candidate.segments, note,
    });
  };

  // 11-20 同一场服务在两份档案各计一次（时间部分重叠）
  proof('qin', 'linold', 'shelf', 1, 540, 700, '旧档签到：借阅区图书整理');
  ids.oldShelf = apply('linold', 'shelf', 540, 690, '转入前在图书馆整理书架').claim.id;
  approve(ids.oldShelf, 'qin', '旧档原主管核验：150 分钟');

  proof('tang', 'linnew', 'help', 1, 630, 780, '新档签到：社区导览交接');
  ids.newHelp = apply('linnew', 'help', 630, 780, '转入后参加社区导览').claim.id;
  approve(ids.newHelp, 'tang', '新档主管核验：150 分钟');

  // 11-21 两边各自互不相交的有效区段
  proof('qin', 'linold', 'reading', 1, 510, 630, '旧档签到：阅览室协助');
  ids.oldReading = apply('linold', 'reading', 510, 600, '阅览室值班整理').claim.id;
  approve(ids.oldReading, 'qin', '旧档原主管核验：90 分钟');

  proof('tang', 'linnew', 'exhibit', 1, 540, 780, '新档签到：校园导览');
  ids.newExhibit = apply('linnew', 'exhibit', 660, 750, '下午校园导览讲解').claim.id;
  approve(ids.newExhibit, 'tang', '新档主管核验：90 分钟');

  // 11-23 同一张凭证编号进入两份档案，区段不一致 → 归属待判定
  proof('tang', 'linold', 'open-day', 1, 600, 720, '开放日签到（旧档转录）', 'VCH-1123-07');
  ids.oldOpen = apply('linold', 'open-day', 600, 720, '开放日引导（旧身份登记）').claim.id;
  approve(ids.oldOpen, 'tang', '开放日主管核验旧档段：120 分钟');

  proof('tang', 'linnew', 'open-day', 1, 660, 780, '开放日签到（新档补录）', 'VCH-1123-07');
  ids.newOpen = apply('linnew', 'open-day', 660, 780, '开放日引导（新身份登记）').claim.id;
  approve(ids.newOpen, 'tang', '开放日主管核验新档段：120 分钟');

  return { seeded: true, ids };
}
