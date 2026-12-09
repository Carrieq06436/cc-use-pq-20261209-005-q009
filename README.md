# 校园志愿工时核验台

在本机用合成出勤资料登记工时申请，按主管组织核验。申请与证明的交集才可认定。同一个志愿者同一天的有效认定不能相交。审核员可查看所有已占用时间和还可使用的区段。

- `npm start` 打开 http://127.0.0.1:4173，默认使用按需加载。加 `?mode=full` 可使用整包比较。
- `npm test` 执行出勤、工时切分、审核与 HTTP 的业务测试。
- `npm run build` 生成两种构建及校验清单。
- `npm run acceptance` 在 Chromium 1194 运行实际办理并测量冷缓存中脚本传输、布局偏移和任务用时。可用 `CHROMIUM_EXECUTABLE` 改用本机同类可执行文件。

运行时 Node.js 22.23.4，使用锁定的 Rollup 与 Playwright Core。通过 `HOURS_FILE` 指定档案；一个本地进程负责一个文件。演示角色和合成数据只供本机使用。

## 重复档案合并核对（转入新院系）

`npm start` 除原有 `jia`/`mao` 演示外，还播种一组合成身份：林知夏的两份校内档案——`linold`（旧院系 · 图书资料系）与 `linnew`（新院系 · 社区发展学院）。台账覆盖全部关键情形：

- 2026-11-20：旧档 `shelf` 认定 [09:00–11:30]（H1）与新档 `help` 认定 [10:30–13:00]（H2）是同一场日期服务，跨档重叠 60 分钟；合并按并集 [09:00–13:00] 计 240 分钟，重叠只计一次。
- 2026-11-21：旧档 `reading` [08:30–10:00]（H3）与新档 `exhibit` [11:00–12:30]（H4）互不相交，两边区段全部保留（共 150 分钟）。
- 2026-11-23：两份档案的 `open-day`（H5/H6）使用同一张签到凭证 `VCH-1123-07` 但区段不一致，系统不能直接确认归属，进入“归属待判定”，由合并核验员 `lu`（陆衡，学籍档案合并核验员）在台内选择并集 / 仅旧档 / 仅新档 / 不予采用后才允许办结。
- 核对期间可把 H3 的 `reading` 证明更正为 v2（09:00–11:00）：合并拟认会标出受影响区段与新旧证明差异，核对人先到原申请按新版重新核验（H3 产生 v2 凭证、60 分钟），返回刷新后再确认合并。

初始拟认总量为 420 分钟；完成证明重看（H3 90→60）与归属并集判定（+180）后，办结生效总量为 **570 分钟**。合并不改动两份原档：旧申请与历史凭证链接永久可查，凭证返回当时的身份（姓名与院系）；`/api/merges/M1/report?month=2026-11` 与合并台内月度面板按日说明每个采用区段的实际归属（仅旧档 / 仅新档 / 重叠核减 / 归属判定）及原凭证链接。相同旧档、新档重复发起合并返回同一份 `M1`；办结后再次确认（即使换新操作编号）返回同一结果，不新增合并或工时记录；同一操作编号重放由 Vault 回执去重。

移动端冷页预算：401×835、冷缓存与 3G 节流条件下，打开普通未合并档案 `/?mode=compact&student=linold` 至首页可操作，默认入口仅加载 `/scripts/compact/home.js`，累计脚本传输 4853 B（≤ 7 KiB）；合并视图与表单为按需分块。`npm run acceptance:merge` 用真实 Chromium 141 完整走查原档凭证下载、合并拟认、证明更新重看、归属判定、办结、经合并入口再次进入的生效结果与幂等重提，并断言上述预算与零页面错误；可用 `CHROMIUM_EXECUTABLE` 覆盖浏览器路径。

## 办理约定

先收录一个活动的出勤证明再申报。每位志愿者每个活动只有一份申请，但可以有多次核验。活动起止是当天零时起算的分钟数。证明收录只接受新的修订，原版本仍可查。认定提交会同时核对案卷票面、证明版本和操作者看到的可认定区段。如果另一组织先认定了重叠时长，过时的提交会要求刷新。有效认定经确认后才进入个人月度合计；新证明收录只提示待复核。更正后重新签发一版，原正式凭证仍然可下载。可从同日分布、凭证对照、个人月度和组织清册分别回查。

## 本机 HTTP

- `GET /api/evidence?student=jia&event=shelf` 查看证明历史。以 JSON 向此入口提交 `actor`、`request`、`student`、`event`、`rev`、`start`、`end`、`note` 可收录。
- `POST /api/students/jia/apply` 登记，包含 `request`、`event` 和申报范围 `start`、`end` 及 `note`。
- `GET /api/claims/H1` 提供当前证明、待选区段及历史。在同一路径下 `POST /confirm` 提交 `actor`、`request`、`status`、`version`、`proofRev`、`expectedMinutes`、`segments`、`note`。未认定和撤回时提交零分钟和空区段。
- `GET /api/claims/H1/certificate?version=1` 下载一份历史凭证。使用 `/compare?left=1&right=2` 比较两版。
- `GET /api/students/jia/day?day=2026-11-20` 查看当日分布。月度及组织信息通过 `/api/students/jia/report?month=2026-11` 与 `/api/offices/library?month=2026-11` 获取。组织清册还可在组织路径后加 `/export` 下载。
- 档案合并：`GET /api/merges`（可加 `?student=linold`）列出合并；`POST /api/merges` 以 `actor`（须为 `lu`）、`request`、`oldStudent`、`newStudent` 创建或按配对幂等返回 `M1`，响应含实时 `plan`（合并区段、重叠对、归属事项、证明更新、总量）。`GET /api/merges/M1` 读取同一份核对工作区。
- `POST /api/merges/M1/resolve` 提交 `actor`、`request`、`issueId`（形如 `attr-H5-H6`）、`choice`（`union`/`old`/`new`/`exclude`）、`note` 记录有权人员的归属判定。
- `POST /api/merges/M1/confirm` 提交 `actor`、`request`、`revision`、`expectedMinutes`、`rows`（原样回传拟认区段）、`note` 办结；仍有未判定归属返回 409 `merge-unresolved`，拟认依据证明有更新返回 409 `merge-proof-moved`，区段或版本变化返回 409 `merge-moved`；已办结后重复确认返回 `alreadyConfirmed` 与原结果。
- `GET /api/merges/M1/report?month=2026-11` 返回办结后的月度实际归属与可采用工时，每行带原凭证链接及当时身份；`GET /api/claims/H1/certificate?version=1` 等旧链接不受合并影响。
