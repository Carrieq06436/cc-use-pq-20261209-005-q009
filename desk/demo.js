export function sample(desk) {
  if (desk.home('jia').seq !== 0) return;
  desk.intake('qin', {
    request: 'demo-proof-shelf', student: 'jia', event: 'shelf', rev: 1,
    start: 540, end: 690, note: '图书馆纸面签到核验',
  });
  desk.intake('tang', {
    request: 'demo-proof-help', student: 'jia', event: 'help', rev: 1,
    start: 630, end: 780, note: '导览组交接时登记',
  });
  desk.apply('jia', {
    request: 'demo-claim-shelf', event: 'shelf', start: 540, end: 690, note: '整理借阅区书架',
  });
  desk.apply('jia', {
    request: 'demo-claim-help', event: 'help', start: 630, end: 780, note: '协助社区导览',
  });
  desk.intake('qin', {
    request: 'demo-proof-mao', student: 'mao', event: 'reading', rev: 1,
    start: 510, end: 630, note: '阅览室签到核验',
  });
}
