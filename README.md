# Agent Factory · 多 Agent 可视化生产与数据闭环工厂 (v1.0.0)

[English](README.en.md) · [核心能力与模块](#核心能力与模块) · [与旧插件版差异](#与旧插件版的本质差异) · [零密钥一键启动与测试](#零密钥一键启动与离线测试) · [完整架构](docs/architecture.md) · [离线 CLI](docs/cli.md)

**Agent Factory v1.0.0** 是一套完全独立运行的开源**多 Agent 可视化生产与数据闭环工厂**。它基于常驻 **Node.js 24（内置 `node:sqlite`）+ SQLite WAL 队列 + 无头 Pi RPC 多工位执行运行时**，提供开箱即用的**等轴测可视化车间 Web 控制台**，将「派活执行 → 沙箱门禁验收 → 定时自治调度 → Skill/资产复用 → 多平台作品 6 指标漏斗与红黑榜 → 发布前视频打分与 48h 实测对账」串成完整闭环。

---

## 与旧插件版的本质差异

相比早期依赖桌面 IDE 侧栏插件壳的旧版本，`v1.0.0` 完成了彻底的架构独立与脱敏重构：

| 维度 | 旧版插件原型（已淘汰移除） | Agent Factory v1.0.0（现役独立版） |
| --- | --- | --- |
| 运行形态 | 依赖外部 IDE 侧栏插件壳与 TypeScript 编译工作台 | **纯独立 Web 工厂控制台**（零第三方 IDE/侧栏插件依赖，浏览器直开即用） |
| 可视化体验 | 静态列表视图 | **等轴测 3D SVG 可视化车间**（`floor.js` / `scene.js`）、工位传送带、今日班次时间线与出货货架 |
| 执行与门禁 | 局部静态表单 | 常驻 **Node 24 + SQLite WAL + 无头 Pi RPC**（`--mode rpc --no-session`）、三档可配置路由、5h 429 冷却与 `verify_cmd` exit-0 沙箱验收门禁 |
| 业务闭环 | 脱离实测的静态卡片 | **多平台作品 6 指标转化漏斗 + 48h/7d 红黑榜 + 离线/可配置截图录入 + 爆款案例库 + 发前视频打分与 48h 实测对账校准** |
| 隐私与演示 | 容易混入本机配置 | **零私人账号耦合、零外网密钥即可零配置跑通**，内置 100% 合成示范数据（`Studio-Bot` / `Demo-Asset-01` / `demo-work-01`） |

---

## 核心能力与模块

| 模块 | 页面 / 入口 | 核心能力说明 |
| --- | --- | --- |
| **等轴测可视化车间** | `车间` (`#floor`) | 实时渲染多条产线厂房、工位流转传送带、今日 24 小时班次时间线、最近出货货架与成品全文阅读器 |
| **派活、三档路由与沙箱门禁** | `派活` (`#jobs`) | 支持 `auto` / `light` / `main` / `heavy` 三档可配置模型路由、`5h` `429` 冷却熔断、单单相对目录隔离、`verify_cmd` 命令白名单（exit 0 才待验收）与 SHA-256 产物下载 |
| **0-Token 配额节奏监控** | `派活` 顶部面板 | `/api/quota-pace` 双指标进度条（已用比例 vs 时间已过比例）、API 预算池在线校准与跨节点 `recent-work` 脱敏摘要 |
| **审批收件箱** | 顶栏 `提醒` 抽屉 | `/api/inbox` 统一聚合待验收成品（`needs_review`）、未读产线报告与异常告警，支持服务端持久化已读状态 |
| **多平台数据漏斗与红黑榜** | `数据` (`#account`) | 渠道粉丝趋势图、6 指标转化漏斗诊断（同号中位数对比）、48h 生死线 / 7d 资产线红黑榜 CRUD 与 Markdown 导出、1–4 张截图录入接口（离线模拟/可配置视觉端点） |
| **爆款案例库与发前视频打分** | `案例与打分` (`#showcase`) | 合成爆款/差评拆解库（支持一键填入派活单）+ `video-score` 发布前硬门禁检查、四维 100 分体检单、基线预测与 48h 自动对账校准 |
| **定时自治调度与进度看板** | `排班` / `进度` | 声明式 `jobs/` 定时脚本调度（附 3 条示范产线）、按运行归档的成品清单与四档路线图看板 |
| **Factory Hub 复用库与 CLI** | `Skill` / `资产` / `cli/` | 只读安全浏览通用 Skill 文档与定稿资产指针（拒绝符号链接与路径穿越），配离线 `cli/cli.mjs` 实现跨引擎同步与复用门禁 |

---

## 系统架构图

![工厂系统结构。可视化车间与任务队列共用常驻服务，按需调度无头执行工位并检索复用资产。](docs/images/topology.png)

[查看大图](docs/images/topology.png) · [可编辑 SVG](docs/images/topology.svg) · [工单流转图](docs/images/factory.png) · [完整架构说明](docs/architecture.md)

---

## 零密钥一键启动与离线测试

需要 **Node.js >= 24.11.0**（内置 `node:sqlite` 与 `node:test`）。无需任何外网 API Key 即可启动完整可视化车间并体验合成示范数据：

```powershell
# 1. 安装依赖
npm.cmd install --ignore-scripts --no-audit --no-fund

# 2. （可选）写入 100% 合成示范数据（车间产线、作品漏斗、红黑榜、视频体检单）
node scripts/seed-demo.mjs

# 3. 启动独立 Web 工厂（默认仅监听 127.0.0.1:8790）
npm.cmd start
# 浏览器打开 http://127.0.0.1:8790

# 4. 运行环境与 Pi RPC 自检诊断（零推理消耗）
node scripts/doctor.mjs
```

### 运行全套离线测试（单元 + CLI + 静音无头 Chrome 响应式验收）

所有测试均在**隔离临时目录与随机空闲端口**运行，不读取外部密钥、不发起外部网络请求，无头浏览器测试强制开启 `--headless=new --mute-audio`：

```powershell
# 一键运行全部测试
.\scripts\test.ps1

# 或分步执行（需 Node >= 24.11.0）：
node --test tests/*.test.mjs cli/cli.test.mjs
node tests/ui.mjs
node scripts/doctor.mjs --no-health
```

### 可选环境变量配置

- `FACTORY_PORT`：服务监听端口（默认 `8790`）。
- `FACTORY_BIND_HOSTS`：逗号分隔绑定 IP（默认 `127.0.0.1`，可按需扩展到受信任私网 IP）。
- `FACTORY_DATA_BASE`：自定义 SQLite 与运行态数据根目录（默认仓库根目录）。
- `OPENAI_API_KEY` / `FACTORY_OPENAI_BASE_URL` / `FACTORY_MODEL_MAIN` / `FACTORY_MODEL_LIGHT` / `FACTORY_MODEL_HEAVY`：自定义 OpenAI 兼容端点与三档模型 ID（默认示例 `gpt-5.4` / `gpt-5.4-mini` / `gpt-5.4-pro`）。

---

## 目录结构

```text
agent-factory-lab/
├── packages/
│   ├── daemon/          # Node 24 常驻后端（SQLite WAL、Pi RPC、模型路由、沙箱门禁、analytics、video-score、showcase、inbox、library）
│   └── web/             # 独立零构建 Web 控制台（等轴测车间 scene.js/floor.js、数据漏斗、案例与打分、排班、收件箱、Skill/资产库）
├── cli/                 # 离线 Factory CLI（Skill 跨引擎同步、资产复用门禁、exam-lock）
├── jobs/                # 声明式定时产线（example-selfcheck、daily-briefing-demo、content-qa-demo）
├── library/             # Factory Hub 通用示例 Skill 与合成定稿资产指针索引
├── examples/            # 合成示范数据清单（showcase.demo.json、factory-order.md、catalog.example.json）
├── progress/            # 通用功能进度路线图（roadmap.json）
├── scripts/             # 启动/停止脚本、doctor.mjs 自检、seed-demo.mjs 示范数据生成、score-video.mjs CLI
├── tests/               # 隔离单元测试、模拟 Pi RPC、静音无头 Chrome 全页签 UI 验收
└── docs/                # 架构设计、浏览器安全静音护栏与 CLI 指南
```

## 演示数据说明

本仓库所有内置数据均为 **100% 合成通用示范夹具**（主体统一使用 `Studio-Bot`、`Demo-Asset-01`、`demo-work-01`、`通用短剧/游戏工作室`），不包含任何真实账号、私有媒体原件、个人路径或外网密钥。运行态产物（`data/`、`artifacts/`）均已纳入 `.gitignore`。

---

[MIT License](LICENSE) · Copyright (c) 2026 FromNextWorld
