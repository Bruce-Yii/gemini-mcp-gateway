# Deployment log

> 部署机制（2026-11-24 起）：GitHub push **不再**自动发布 production。
> `vercel.json` 已加 `git.deploymentEnabled.main = false`（commit `05f607c`）。
> 生产部署只能手动触发（`vercel --prod` / dashboard promote），且必须过
> [DEPLOY-POLICY.md](DEPLOY-POLICY.md) 并在此登记。

| 时间 (Asia/Singapore) | Commit | 方式 | 目的 | 结果 | 证据 |
|---|---|---|---|---|---|
| 2026-11-24 00:50 | `87d91af` | CLI（手动） | 验收门 A：部署最新代码并核对 healthz | READY | `commit=87d91af0caf84f1bc2f5ed1fff3ba20bbe234472`，`buildHash=02c96881...`；`/mcp` 401；未做真实客户端/授权验收 |
| 2026-11-24 01:51 | `9ab0e57` | git push 自动（最后一次） | 修复自动部署说明的 docs 提交，被自动上线 | READY | `deploymentId=dpl_8vioi2zsZdF41zGqJTbh61Bg3bts`；healthz `commit=9ab0e57d7c3b1a7ebda548d1319887c1b70a64da` / `buildHash=02c96881...` / `builtAt=2026-11-23T17:51:36.429Z` |
| 2026-11-24 01:59 | `05f607c` | git push | 关掉 main 的自动 production 部署（`vercel.json`） | **未部署** | Vercel deployments API：该 commit 无任何 deployment 记录（含 preview） |
| 2026-11-24 02:02 | `c5a0a06` | git push | 记录部署控制与验收仓库 | **未部署** | 同上 |
| 2026-11-24 02:05 | `36e4c76` | git push | 更新 handoff | **未部署** | 同上 |
| 2026-11-24 02:08 | `34c406d` | git push | handoff 状态更新 | **未部署** | 同上 |
| 2026-11-24 02:16 | `9ab0e57`（复核） | 只读复核 | 确认自动部署已停、生产未漂移 | **PASS** | ① healthz：`commit=9ab0e57…`、`buildHash=02c96881…`、`env=production`、`mode=codemode`；② Vercel `GET /v6/deployments?projectId=…&limit=15`：最新 production 部署仍是 `9ab0e57`（01:51:21），其后 `05f607c/c5a0a06/36e4c76/34c406d` 全部 `deployed=false`；③ 无 preview 部署产生 |

| 2026-11-24 02:57 | `d1f36ba` | CLI（手动） | 合并 #6/#7 后部署：owner 标记 + 入站 origin 一致 | READY | `deploymentId=dpl_7qGruKcZ8ffE7rri6erS6ZaiqiNS`；healthz `commit=d1f36ba…` / `buildHash=a1002d86…`；两域名的 issuer/resource/CIMD/401 各自与请求 host 一致 |

| 2026-11-24 06:40 | `1481408` | P0 fixes deployment (v2 plan IO, capture options, allow/deny, commitSha, queue LRU) | READY | healthz commit=1481408… buildHash=c604c31a…; `/mcp` 401 |

| 2026-11-24 07:45 | `5039ac6` | CLI（手动） | PR80-101 feedback 修复：GitHub/API、写前预检、结构化截断、feedback eval profile | READY | healthz `commit=5039ac69d4e514bc11cdcc4fb2ce19d7dd5e234a` / `buildHash=c060691d006e5f3d6c590740e560ae5e76ab3a42`；`deploymentId=dpl_Ao5R8WoDpZZfXQbjxEeLVFFMntZ3`；`/mcp` 401 |

| 2026-11-24 13:43 | `3dd206f` | CLI（手动，`vercel --prod`） | 合并 Issue #15 优先修复：`issue_write` 成功后 URL 兜底补齐顶层 `number` + `fileResult` 对完整 ~40KB 文件的 `truncated:true` 假阳性（tail-only 判定） | READY | `deploymentId=dpl_8J71rsV3hFbmAdVXWUAqvGZsqrdU`；healthz `commit=3dd206f7238491e93f15c3ce39bce37c0e4bceba` / `buildHash=25a35e6e250342fb25c22de01527dccc99765f9c` / `builtAt=2026-11-24T05:43:43.432Z`；`env=production`、`configLoaded=true`、`mode=codemode`；部署前全量 `npm test` 最终 1537/1531/0/6（前两次各现一例时间敏感抖动，定向复跑通过） |

| 2026-11-24 14:02 | `3dd206f` | CLI（手动，同 commit redeploy） | 配置 production `CLIENT_PLATFORM_OAUTH_MAP`（`ALLOWED_CLIENT_ID` → `gemini`，1 key JSON；不打印值）后重新部署使 env 生效 | READY | `deploymentId=dpl_6MdJAy2eVD9Re4ZcqduXyh9jvQvD`；healthz `commit=3dd206f…` / `buildHash=25a35e6e…`（与上一行一致，docs/env-only 变更未改 buildHash） |

| 2026-11-25 00:00 | `9eb0c7a` | CLI（手动，`vercel --prod`，带 `--build-env VERCEL_GIT_COMMIT_SHA`） | 部署 main `9eb0c7a`（PR #23 评测闭环工具层 + #24 双窗口证据 + #25 子代理编排 + #26 OAuth owner 审批口令保护）；production 新增 `OAUTH_APPROVE_PASSPHRASE`（Secret，值不记录），`ALLOW_DCR_FOR_CHATGPT` 已存在按跳过 | READY | `deploymentId=dpl_FHYvwXwtEmp1BP47noMUnAQkRB8U`；healthz `commit=9eb0c7aa3d10d777d3066f858a67be39cc8303dd` / `buildHash=7b594db7ce6cd9d1f8f7fad52464b1f8c8e7bd34` / `builtAt=2026-11-24T16:00:25.012Z`；`env=production`、`configLoaded=true`；部署前干净 worktree `npm test` 1560/1546/0/6 |
| 2026-11-25 00:07 | `9eb0c7a` | CLI（手动，env-only redeploy + `--build-env`） | 覆盖 production `ALLOW_DCR_FOR_CHATGPT=1`（Secret；旧值非 1，未记录值）并同 commit 重部署，启用 ChatGPT DCR；passphrase env 保持 | READY | `deploymentId=dpl_cDgpaC5w1KQuhQtAkMFiAChsbLEM`；healthz `commit=9eb0c7a…` / `buildHash=7b594db7…` / `builtAt=2026-11-24T16:07:28Z`；DCR 合法 ChatGPT 回调 probe 返回 200（client `gmc_4eeeeff9…`），此前为 403 disabled |

> 注：同 commit 的前两次 CLI 部署因本地 worktree/clone 缺少 GitHub 远端元数据，healthz 落为 `commit=unknown`；已由本行带 `VERCEL_GIT_COMMIT_SHA` 的部署覆盖，生产只以 `dpl_FHYvwXwtEmp1BP47noMUnAQkRB8U` 为准。

| 2026-11-25 01:55 | `f2002d9` | CLI（手动，`vercel --prod`，带 `VERCEL_GIT_COMMIT_SHA`） | 合并 #29：Linear 切 `static_bearer`（`/mcp/readonly` + `LINEAR_API_KEY`），Notion 恢复网关自有 OAuth（owner=gateway）；production 新增 `LINEAR_API_KEY` / `UPSTREAM_OAUTH_ADMIN_KEY` Secret；Notion OAuth 已发起（302 → mcp.notion.com/authorize），待用户 Authorize | READY（AUTH PENDING） | `deploymentId=dpl_6P2Ww8vsTHXbbSF98GTE55HKitB4`；healthz `commit=f2002d9…` / `buildHash=3b1a0772…` / `builtAt=2026-11-24T17:54:55.59Z`；Notion callback 未到，工具可用性未验收 |

> 2026-11-25 01:56 Notion 网关 OAuth callback 已存储：`owner=gateway`、`source=gateway-dcr`、`refresh=yes`；直接对 Notion `tools/list` 返回 200；生产 gateway runtime 请求下工具挂载待复验。Linear `LINEAR_API_KEY` 已配，`/mcp/readonly` 直连 200。

| 2026-11-25 03:14 | `42caaf2b9b8d8ce2f894efb2124a4036bf58ce72` | CLI（手动，`vercel --prod`，带 `VERCEL_GIT_COMMIT_SHA`） | 部署 main `42caaf2`：PR #28 评测五根因 + #30 R2 weekly scorecard/429 + #31 Notion gateway OAuth token 注入修复 + #32 文档同步；ChatGPT env map 已含 chatgpt 映射 | READY（Notion runtime 待在线实测） | `deploymentId=dpl_DLBySiFi6P63sQnpoYEiSB2DDowM`；healthz `commit=42caaf2…` / `buildHash=27e67f39…` / `builtAt=2026-11-24T19:13:54.938Z`；未声称 Notion 已恢复 |

| 2026-11-25 06:52 | `13287877a0de4b9e9c9a0ce78577a4db9c3a3ca4` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | 部署 main `1328787`：PR #33 评测闭环/防假绿、#39 Issue #15 契约收口（waitForPrChecks 聚合、writeFiles 防静默、normalizeMerge 补 number/url、Linear 防爆窗）、#38 客户端 Profile 隔离（OAuth client_id → profile + 4 维插槽）、#45 wireShape 指纹 + 单次 R2 读取/增量同步 | READY（runtime 待真实客户端复验） | `deploymentId=dpl_BtmSxXazqvfP2yJvpp1zPz6WeDZs`；healthz `commit=1328787…` / `buildHash=1e73e4aa…` / `builtAt=2026-11-24T22:52:44.956Z`；Vercel API 实查 `meta.githubCommitSha=1328787…`（非空，AT-XU-01 SHA 缺口消除） |

| 2026-11-25 09:35 | `69af629d0b145f8feea30d32b4bb737db5c34c5a` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | 部署 main `69af629`：PR #47 评测 Runner/Index 与 R2 蒸馏设计骨架、#48 蒸馏管道 + 凭证脱敏规则、#50 题库口径、#49 T0 小闭环 | READY | `deploymentId=dpl_BuxyBEru1DJawNxg5i1FAtKzpUjs`；healthz `commit=69af629…` / `buildHash=fbdcefdf…` / `builtAt=2026-11-25T01:35:07.491Z`；Vercel API 实查 `meta.githubCommitSha=69af629d0b145f8feea30d32b4bb737db5c34c5a` |

| 2026-11-30 10:32 | `2f87f59c320ff054bb19d4ab7df78f21094c9b92` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | Linear 全权限（PR #56）：上游改 `/mcp`，清空 denyTools，所有客户端可写 | READY | `deploymentId=dpl_GdnUytvq7WGgAc2hXcuqnZMk7xPy`；healthz `commit=2f87f59…` / `buildHash=cd77e299…`；Vercel API 实查 `meta.githubCommitSha=2f87f59c320ff054bb19d4ab7df78f21094c9b92` |

| 2026-12-02 07:51 | `7dad82deee235fafb50d0f49be55766b61c229f3` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | 收尾构建（PR #63）：尺子校准（client-observed 子调用错误）、BC-024 select 连字符/下划线兼容、BC-023 50s 软超时 EXECUTION_TIMEOUT、蒸馏候选 1 promote + 4 reject 清零 | READY | `deploymentId=dpl_THFVaghgH56ykwLabJfu2dcm2j2N`；healthz `commit=7dad82d…` / `buildHash=ba83d1d4…` / `builtAt=2026-12-01T23:51:43.000Z`；Vercel API 实查 `meta.githubCommitSha=7dad82deee235fafb50d0f49be55766b61c229f3` |

| 2026-12-02 08:58 | `b1b785b2528f5299662e3d93198025c6f73b13c7` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | 封版构建（PR #64）：清除全仓误写的 Linear identifier 枚举（BC-029）+ 按 7dad82d 实测真值清账；含 BC-023 软超时与 BC-024 select 兼容 | READY | `deploymentId=dpl_5aKo1Kt9H6dBmaW7kfNji7EvKiG8`；healthz `commit=b1b785b…` / `buildHash=44309bd9…` / `builtAt=2026-12-02T00:58:48.000Z`；Vercel API 实查 `meta.githubCommitSha=b1b785b2528f5299662e3d93198025c6f73b13c7` |

| 2026-12-02 11:53 | `5c01f6cf584444f38eb382643ac42d2b5f2ea943` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | v1.0 收尾构建：含 PR #66（INDEX T0 回归 + repoGrep include 兼容）与 2026-12-02 T0 final active-eval 记录；真实模型闭环因 ANALYZER_MODEL 未授权暂未完成（见 BADCASES/台账备注） | READY | `deploymentId=dpl_E5pYhQwUntkZ1bYC4f8SkrVz9uNH`；healthz `commit=5c01f6c…` / `buildHash=837c5b5f…` / `builtAt=2026-12-02T03:53:16.000Z`；Vercel API 实查 `meta.githubCommitSha=5c01f6cf584444f38eb382643ac42d2b5f2ea943` |

| 2026-12-10 17:56 | `57addf1ca39c3376eac9d78402e786b03aeb7e8a` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #67（`unwrap()` 返回纯正文，不再混入 download notice）+ PR #68（`ALLOW_DCR_FOR_GEMINI` carve-out，修 Gemini 连接器 not-found）；已加生产 env `ALLOW_DCR_FOR_GEMINI=1` | READY | `deploymentId=dpl_5iy5EqsSrxXqXjQnBaSbUD1w81Wt`；healthz `commit=57addf1…` / `buildHash=b0955f69…`；线上实测 `POST /oauth/register` 返回 200 + client_id（此前 403） |

| 2026-12-10 18:20 | `59bc12c60e84e73eb527e58ff6a0c87812ef74ec` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #69：`sync-captures` 停止静默丢数据（manifest/retain 边界对齐 + 数组 envelope 展平）、Linear `list_issues` 补 `state` 合法值（open/closed） | READY | `deploymentId=dpl_GgmeCZMsK8HcYKvcG5feSK9vyGn4`；healthz `commit=59bc12c…` / `buildHash=556fd3b5…`；5 上游仍全部挂载 |

| 2026-12-10 20:10 | `3f824da8dfa61fd7dbbedea0a5e0c5d365caa0e5` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #70：截断标记全量扫描（嵌套截断落在 body 中部，此前 8 天窗口少算 6/21 条） | READY | `deploymentId=dpl_BdYAe3d5wGPDUqUuRtdxVnMuAJ7Z`；healthz `commit=3f824da…` / `buildHash=556fd3b5…`；5 上游全部挂载 |

| 2026-12-11 19:00 | `2e56a9f68fde6ea8268ce44c75baf48cf31cc05c` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #71：压缩工具描述，`tools/list` 23,072 -> 18,053 字节（修复部分 Gemini 节点在 tools/list 后不挂载工具、返回 not-found） | READY | `deploymentId=dpl_2DRAPkN32gpfX4Gb3sXymgNkuCcN`；healthz `commit=2e56a9f…`；32 个 codemode helper 全部保留；三端描述同步压缩 |

| 2026-12-11 20:40 | `a7d259b61383a0abb9ab4d7817c54c6a24c7cd3f` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #72：免费模型失败原因写入 `analyzerRun.errorMessage`（capture-daily 连挂 4 次但 artifact 只有 `http_error` 分类，查不出原因） | READY | `deploymentId=dpl_Eqv7fkWzzARNYZzNmQECzMXR5SLX`；healthz `commit=a7d259b…`；5 上游全部挂载；成功路径仍保持历史四字段形状 |

| 2026-12-11 21:50 | `2ef473824d9384750d7fbe6da467c3f25a898e81` | CLI（手动，`vercel --prod --meta githubCommitSha=<sha> --build-env VERCEL_GIT_COMMIT_SHA=<sha>`） | PR #74：停用 `capture-daily` 的 cron 定时触发（保留手动 dispatch），移除已退役的 `hy4-flash-free` 内置默认模型（缺配置时 `not_configured` + 退出码 1，不发请求、不假绿） | READY | `deploymentId=dpl_GDJjVtNthvCqdqNe1dyuJLu7B2B6`；healthz `commit=2ef4738…`；5 上游全部挂载；lead 9 项独立检查全过 |

| 2026-12-13 07:20 | `26bb2608db49360496395561264797b5eee88276` | CLI（手动） | PR #75：**修复 12-01~12-13 的生产故障** —— 移除可选 `search.queries` 上的 `minItems: 1`（可选属性带 minItems 使 Gemini 判定整个工具面非法，三个工具全部 `not-found`） | READY | `deploymentId=dpl_4kHxj7eFhXPt3naNXkW9G7symMjp`；healthz `commit=26bb260…`；`tools/list` 18,040 字节、不含 minItems；新增"任一可选属性不得声明 minItems"通用护栏 |

| 2026-12-13 09:00 | `5322eb8d571dab3a33f16f4d07a7447e1f5e53a9` | CLI（手动） | PR #76：入站请求体上限 1 MiB → 5 MiB（owner 指定）；`server.js` 与 `oauth.js` 两处同步；输出预算 20,000 字符**未动**（有测试钉死两者独立） | READY | `deploymentId=dpl_FmuabQSgRhpzFFnFK1PKJEcws9FQ`；healthz `commit=5322eb8…`；实测 12-11~13 共 55 次 tools/call 最大请求体 4,246 字节、最大响应 56,945 字节，从未触及旧 1 MiB，本次为容量预留 |

## 规则

- 每次部署前过 [DEPLOY-POLICY.md](DEPLOY-POLICY.md) 检查；
- 记录 commit、方式、目的、healthz 证据、对应 acceptance gate；
- 生产部署必须手动发起，并登记 deploymentId；
- docs/tests-only 不部署；
- 自动部署关闭后，push 到 main 不再改变生产；若发现 healthz commit 变化而本表无记录，按事故处理。

## Preview（非生产）部署 — 2026-11-24 02:26 / 02:32

`main` 关闭自动部署后，**branch push 仍会生成 preview 部署**（保留 preview 是有意选择）：

| 时间 | 分支 / commit | 类型 | 说明 |
|---|---|---|---|
| 02:26 | `fix/auth-owner-marking` / `2f79eaf` | preview | PR #6；target 非 production，生产仍 `9ab0e57` |
| 02:32 | `fix/oauth-origin-consistency` / `6c5d910` | preview | PR #7；同上 |

另：`1cd94ab`、`cad0dd2` 两个 main docs 提交均**无** deployment（已复核）。
若要连 preview 也不生成，需要把 `git.deploymentEnabled` 扩成 `{"*": false}` 并手动部署一次。

## 未登记的部署历史（2026-11-24 01:12 复核）

2026-11-23 07:31 — 2026-11-24 01:12 期间共 **40 次**自动 production 部署（Vercel API 实查），
本表此前只登记了 `87d91af` 一次。历史不可追溯部分按 `INDEPENDENT-REVIEW-2026-11-24.md`
记为 A 门 PARTIAL 的原因之一；不补造记录。
