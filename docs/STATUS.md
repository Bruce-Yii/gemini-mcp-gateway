# 项目实时状态雷达（STATUS）

> **治理标记**：`[云端总控]` 基于 `2ef4738`（`dpl_GDJjVtNthvCqdqNe1dyuJLu7B2B6`）线上逐项实测刷新（2026-12-01）。  
> **原则**：只写经实测验证的真实状态，不拿离线单测冒充线上通过，不隐藏未完成的人工安全善后项。

## 1. 当前基线快照

| 维度 | 当前状态 | 证据 |
|---|---|---|
| **生产部署** | `2ef4738`（`dpl_GDJjVtNthvCqdqNe1dyuJLu7B2B6`，`buildHash: 556fd3b5…`，`READY`） | `vercel__list_deployments` 实查 `meta.githubCommitSha = 2ef4738e…` |
| **线上 5 大上游** | **5/5 `observed`（合计 289 tools）**：Figma 51 / GitHub 42 / Linear 66 / Notion 53 / Vercel 77 | `2ef4738` 现场 `codemode.services()` + `notion__notion_get_self` + `linear__list_teams` + `linear__list_issues` 均真通 |
| **自动化评测 & CI** | 测试数字以 lead 最近一次实跑为准；`check-module-boundaries` 0 违规；`check-eval-closure` 2/2 PASS。**`capture-daily` 定时 cron 已停用（2026-12-11），只保留手动 dispatch**；此前的 `success` 已核实为 `EMPTY_WINDOW`+`llmExecuted=false` 假绿，不能当绿灯 | 手动 dispatch 命令见 `AGENTS.md` §3.1.2 / `docs/CAPTURE-ANALYZER.md` §7.2 |
| **6 天尺子校准实证** | 11-25→11-30 共 **736 请求 / 4 OuterErrors (0.54%) / 58 SubCallErrors (5.56%) / 936 SubCalls**，11-25 命中 12 次（含已知 7 次 Linear/Notion 报错） | `tests/meta-eval-subcalls.test.js`（真实脏包回归） |
| **评测题库与候选池** | 4 批 67 道全规格直跑精题（`INDEX.json totalTasks=67`）+ `RUNNER.md`；`candidates.json` 待审清零（`pending=0 / promoted=1 / rejected=4`） | `docs/eval/suites/INDEX.json` & `candidates.json` |
| **定位与原则** | **自用重度工程底座**（见 [RETROSPECTIVE-2026-11-25.md](RETROSPECTIVE-2026-11-25.md) 与 [AI-COLLAB-POSTMORTEM.md](eval/AI-COLLAB-POSTMORTEM.md)）；**工具层零审批原则**（仅保留公网入站防盗锁 `OAUTH_APPROVE_PASSPHRASE`） | Owner 拍板 + A/B 对照实测结论 |

## 2. 上游服务实测台账（`2ef4738`）

| 上游 | 工具数 | 鉴权方式 | 线上状态 | 备注 |
|---|---:|---|---|---|
| **GitHub** | 42 | PAT | ✅ `observed` | 修复原生 Gemini 吞 `resource` 正文、40KB 假截断、`repoGrep` 递归全仓、`waitForPrChecks` 聚合 |
| **Vercel** | 77 | OAuth | ✅ `observed` | 突破 Gemini 白名单限制；`list_deployments` 双层嵌套已解包；`meta.githubCommitSha` 实查非空 |
| **Linear** | 66 | `static_bearer` PAT（`LINEAR_API_KEY`，full access） | ✅ `observed` | PR #56 放开 full access；`fields` 实测合法枚举 `id,title,status,team,url,updatedAt`（旧 5 个刷新 env 已清理；PAT 待人工轮换） |
| **Notion** | 53 | 网关自有 OAuth/DCR（KV `owner=gateway`） | ✅ `observed` | 已稳定运行 120h+；`select:` 兼容连字符/下划线已实测通过；旧 5 个刷新 env 已清理（Upstash 旧 DSH v1 grant 待人工清理） |
| **Figma** | 51 | OAuth | ✅ `observed` | Starter 套餐控频使用 |

## 3. 剩余诚实尾巴（不隐瞒、不凑全绿）

1. **`BC-029` 防呆枚举热修（本 PR）**：线上实测抓出 `src/clients/*/prompts.js` 误把 `identifier` 写进了 Linear `list_issues.fields` 合法枚举，本 PR 已在全仓 3 端 prompts + 2 个测试 + 金标题库清除，**待部署上线后最终生效**。
2. **`BC-023` 软超时（50s）**：代码与单测已合入 `2ef4738`，但未在生产环境人为制造 50s 卡死触发，诚实标为单测通过。
3. **2 项人工安全善后**：① 在 Linear 后台手动轮换 `LINEAR_API_KEY`；② 在 Upstash Redis 控制台移除旧 DSH Notion v1 grant。
4. **长期备忘 Open Issues**：#27（Client Registry 替代 DCR，仅开源前需要）、#2/#3（历史多客户端追踪，可按需关闭）。
