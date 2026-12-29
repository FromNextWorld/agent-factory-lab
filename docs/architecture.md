[首页](../README.md) · [系统结构](#1-系统架构与数据边界) · [工单与沙箱门禁](#2-工单流转与沙箱门禁) · [数据与打分闭环](#3-数据漏斗与发前打分闭环) · [离线 CLI](cli.md)

# Agent Factory v1.0.0 系统架构与数据边界

**Agent Factory** 是一套独立运行的多 Agent 可视化生产与数据闭环工厂。它以常驻 **Node 24 + SQLite WAL + 无头 Pi RPC** 为底座，通过独立 Web 控制台完成任务派发、沙箱验收、定时自治调度、Skill/资产指针复用、多平台作品漏斗分析以及发布前视频打分与 48h 对账校准。

## 1. 系统架构与数据边界

![工厂系统结构。可视化车间与任务队列共用常驻服务，按需调度无头执行工位并检索复用资产。](images/topology.png)

[查看大图](images/topology.png) · [可编辑 SVG](images/topology.svg)

| 数据域 | 存储位置 | 读写与隔离边界 |
| --- | --- | --- |
| 高频任务与指标账本 | `data/factory.db`（SQLite WAL） | 统一存放工单队列、事件流、模型健康与 5h 429 冷却、定时运行记录、多平台作品快照与红黑榜 |
| 交付成品与体检媒体 | `artifacts/`、`data/job-state/`、`data/video-score-media/` | 按单独立相对目录隔离，单文件 ≤ 10 MB、单单 ≤ 100 件且总计 ≤ 30 MB，经 SHA-256 登记后只读下载 |
| 复用知识母库 | `library/skills/`、`library/assets/` | Web 端严格只读，拒绝符号链接、硬链接与路径穿越；配合 `cli/cli.mjs` 实现跨工具同步与复用门禁 |
| 定时产线定义 | `jobs/<id>/job.json` + `run.mjs` | 声明式班次与脚本入口，启停覆盖写入 `data/jobs-overrides.json`，不污染源码树 |
| 示范案例与进度看板 | `examples/showcase.demo.json`、`progress/roadmap.json` | 100% 合成示范条目，支持零密钥直接浏览与体验完整交互 |

## 2. 工单流转与沙箱门禁

![工单流转图。明确需求、查已有资产与 Skill、派给对应模型档位、执行沙箱验收命令并在通过后归档沉淀。](images/factory.png)

[查看大图](images/factory.png) · [可编辑 SVG](images/factory.svg) · [工单示例](../examples/factory-order.md)

```mermaid
flowchart LR
    A["一句话派活 / 案例直派"] --> B["三档模型路由与冷却状态机"]
    B --> C["无头 Pi RPC (--mode rpc --no-session)"]
    C --> D{"verify_cmd 沙箱验收"}
    D -->|退出码非 0| E["标记失败并保留日志"]
    D -->|退出码 0 + 脱敏校验| F["进入审批收件箱 (needs_review)"]
    F -->|打回| E
    F -->|通过结单| G["SHA-256 成品归档 + 资产/Skill 复用"]
```

- **三档可配置路由**：`auto` 默认走主力 `main`，遇到 429/上游故障自动降级 `light` 并记录 5 小时冷却；`heavy` 严格限定为手动显式选择，自动档绝不越权升级。
- **单单沙箱白名单**：`verify_cmd` 仅允许 `true`、`false`、`exit N`、`pwd`、`ls`、`mkdir`、`cat`、`test -f/-e/-s`、`wc -l/-c`、`grep -qF`、`node --check`（支持 `&&` 串联），拒绝命令注入、路径穿越、隐藏目录与符号链接。

## 3. 数据漏斗与发前打分闭环

1. **发布前体检（`video-score`）**：通过 `POST /api/video-scores/evaluate` 检查标题密度、片长匹配、响度范围（-18 ~ -13 LUFS）、前 0.8s 起手与平台合规 5 项硬门禁，结合四维 100 分权重（前 3 秒钩子 35 / 节奏密度 25 / 内容兑现 20 / 转粉锚点 20）与同号历史中位数输出预测区间。
2. **多平台数据录入与 6 指标漏斗（`analytics`）**：支持结构化 JSON 与 1–4 张手机数据截图导入（`POST /api/analytics/mobile-snapshot`，无外网密钥自动走离线模拟解析，配置 `OPENAI_API_KEY` 可走可配置视觉端点），自动计算净增粉、千播涨粉、评藏深度率、总互动率与同号中位数差值。
3. **48h 实测对账与红黑榜沉淀（`reconcile` + `redblack`）**：每次数据同步或截图录入自动触发 `videoScores.reconcile()`，标注 `beat`（超预期）/ `matched`（命中）/ `missed`（低于预期），并自动生成 48h 生死线与 7d 资产线红黑榜候选结论，支持一键导出 Markdown 给下一轮选题复用。
