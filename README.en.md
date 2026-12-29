# Agent Factory · Standalone Visual Multi-Agent Factory & Analytics Closed-Loop (v1.0.0)

[中文](README.md) · [Core Modules](#core-modules) · [Upgrade from Legacy Plugin](#what-changed-from-the-legacy-plugin) · [Zero-Key Quick Start](#zero-key-quick-start--offline-tests) · [Architecture](docs/architecture.md) · [Offline CLI](docs/cli.md)

**Agent Factory v1.0.0** is a standalone, open-source **visual multi-agent production and analytics closed-loop workbench**. Built on a resident **Node.js 24 (`node:sqlite` WAL) daemon and headless Pi RPC multi-station runtime**, it delivers an **isometric visual workshop Web console** with zero external IDE plugin dependencies, connecting task dispatch, sandboxed `verify_cmd` acceptance gates, scheduled autonomous jobs, Skill/asset pointer reuse, multi-platform 6-metric conversion funnel diagnostics, and pre-publish video scoring with 48h real-world reconciliation.

---

## What Changed from the Legacy Plugin

Compared with earlier prototypes that relied on a desktop IDE sidebar shell and a TypeScript local workbench, `v1.0.0` is a clean, standalone rewrite:

| Dimension | Legacy Prototype (Removed) | Agent Factory v1.0.0 (Standalone) |
| --- | --- | --- |
| Runtime Shell | Coupled to external IDE sidebar plugin & TS workbench | **Standalone Web Factory Console** — open directly in any browser with zero IDE plugin coupling |
| Visual Floor | Static list views | **Isometric 3D SVG Workshop** (`scene.js` / `floor.js`), live station conveyor belts, 24h shift timeline, and deliverables shelf |
| Execution & Gates | Local static state | Resident **Node 24 + SQLite WAL + Headless Pi RPC** (`--mode rpc --no-session`), 3-tier configurable routing, 5h `429` cooldown, and exit-0 sandboxed `verify_cmd` gate |
| Analytics Loop | Static hypothesis cards | **Multi-platform 6-metric funnel diagnosis, 48h/7d Red/Black board, offline/configurable screenshot ingest, benchmark case library, and pre-publish `video-score` + 48h reconciliation** |
| Demo Readiness | Required manual setup | **Zero API keys required** — ships with 100% synthetic generic studio fixtures (`Studio-Bot`, `Demo-Asset-01`, `demo-work-01`) |

---

## Core Modules

| Module | View / Endpoint | Capabilities |
| --- | --- | --- |
| **Isometric Visual Workshop** | `Workshop` (`#floor`) | Interactive isometric factory buildings, production station conveyor belts, 24h shift timeline SVG, recent deliverables shelf, and full-text report modal |
| **Task Dispatch & Sandbox Gate** | `Dispatch` (`#jobs`) | Configurable `auto` / `light` / `main` / `heavy` model routing, 5h `429` cooldown persistence, per-task relative sandbox directory, allowlisted `verify_cmd` (exit 0 required for review), and SHA-256 verified artifact downloads |
| **0-Token Quota Pace Monitor** | `Dispatch` overview | `/api/quota-pace` elapsed-time vs. usage pace bars, API credit ledger calibration, and cross-node redacted `recent-work` feed |
| **Approval & Alert Inbox** | Header `Inbox` drawer | `/api/inbox` aggregates pending review tasks (`needs_review`), unread job reports, and failure alerts with server-persisted read state |
| **Multi-Platform Analytics & Red/Black Board** | `Analytics` (`#account`) | Channel follower trend sparklines, 6-metric conversion funnel diagnosis against peer medians, 48h/7d Red/Black playbook CRUD + Markdown export, and 1–4 screenshot ingestion (offline mock or configurable OpenAI-compatible vision endpoint) |
| **Benchmark Showcase & Video Score** | `Showcase & Score` (`#showcase`) | Synthetic viral/pitfall case breakdown (one-click handoff to dispatch form) + `video-score` pre-publish hard gates, 4-dimension 100-point scorecard, baseline prediction, and automatic 48h reconciliation |
| **Scheduled Jobs & Roadmap** | `Schedules` / `Progress` | Declarative `jobs/` scripts with per-run deliverable manifests and 4-tier studio progress board (`progress/roadmap.json`) |
| **Factory Hub Library & CLI** | `Skills` / `Assets` / `cli/` | Read-only safe browsing of reusable Skills and finalized asset pointers (rejects symlinks & traversal), paired with offline `cli/cli.mjs` for cross-harness skill sync and reuse gates |

---

## Zero-Key Quick Start & Offline Tests

Requires **Node.js >= 24.11.0** (built-in `node:sqlite` and `node:test`). No external API key is required to boot the full workshop with synthetic demo data:

```powershell
# 1. Install dependencies
npm.cmd install --ignore-scripts --no-audit --no-fund

# 2. (Optional) Seed 100% synthetic demo data (workshop runs, analytics works, red/black board, video scorecards)
node scripts/seed-demo.mjs

# 3. Start standalone Web console (binds to 127.0.0.1:8790 by default)
npm.cmd start
# Open http://127.0.0.1:8790

# 4. Run zero-inference diagnostics & Pi RPC check
node scripts/doctor.mjs
```

### Run Full Offline Test Suite

All tests run against isolated temporary directories and ephemeral loopback ports with zero real credentials, and headless Chrome UI tests enforce `--headless=new --mute-audio`:

```powershell
# Full suite (unit + CLI + muted headless Chrome responsive QA)
.\scripts\test.ps1

# Or individually (Node >= 24.11.0):
node --test tests/*.test.mjs cli/cli.test.mjs
node tests/ui.mjs
node scripts/doctor.mjs --no-health
```

### Optional Environment Variables

- `FACTORY_PORT`: Listen port (default `8790`).
- `FACTORY_BIND_HOSTS`: Comma-separated bind IPs (default `127.0.0.1`).
- `FACTORY_DATA_BASE`: Custom runtime data directory for SQLite and artifacts (default repo root).
- `OPENAI_API_KEY`, `FACTORY_OPENAI_BASE_URL`, `FACTORY_MODEL_MAIN`, `FACTORY_MODEL_LIGHT`, `FACTORY_MODEL_HEAVY`: Optional OpenAI-compatible API endpoint and 3-tier model IDs (defaults: `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.4-pro`).

---

## Repository Structure

```text
agent-factory-lab/
├── packages/
│   ├── daemon/          # Resident Node 24 backend (SQLite WAL, Pi RPC, model routing, sandbox gate, analytics, video-score, showcase, inbox, library)
│   └── web/             # Zero-build standalone Web console (isometric scene.js/floor.js, analytics, video-score, showcase, schedules, inbox, library)
├── cli/                 # Offline Factory CLI (cross-harness Skill sync, asset reuse gate, exam-lock)
├── jobs/                # Declarative scheduled demo pipelines (example-selfcheck, daily-briefing-demo, content-qa-demo)
├── library/             # Generic reusable Skills & synthetic finalized asset pointer registry
├── examples/            # Synthetic showcase & workflow templates
├── progress/            # Generic roadmap board (roadmap.json)
├── scripts/             # Daemon launchers, doctor.mjs, seed-demo.mjs, score-video.mjs
├── tests/               # Isolated unit tests, mock Pi RPC, muted headless Chrome multi-viewport UI QA
└── docs/                # Architecture, browser mute safety, and CLI documentation
```

## Synthetic Demo Data Policy

All bundled examples, showcase cases, analytics seeds, Skills, and asset pointers are **100% synthetic generic fixtures** (`Studio-Bot`, `Demo-Asset-01`, `demo-work-01`). No private accounts, personal paths, or real API credentials exist anywhere in the repository. Runtime state (`data/`, `artifacts/`) is gitignored.

---

[MIT License](LICENSE) · Copyright (c) 2026 FromNextWorld
