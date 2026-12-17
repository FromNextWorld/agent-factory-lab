# Agent Factory & Cognition Lab

[中文](README.md) · [Factory](#how-the-factory-runs) · [Cognition Lab](#cognition-lab) · [Installation](#install-the-chinese-language-orca-plugin) · [Architecture](docs/architecture.md) · [Acceptance checks](docs/acceptance.md)

**One Orca workbench, two starting points.** Open a Factory work order when you know what to deliver. Start with the Cognition Lab when you want to test an idea. The Factory handles day-to-day production and reuse. The Lab records evidence for and against a hypothesis. Its impact on creative decisions remains unproven.

![Factory architecture. A personal workspace and project pipelines share a work order service, which coordinates execution stations and reusable resources.](docs/images/topology.png)

The diagram shows the full working setup. The open-source Orca plugin implements the local workflow. External pipelines, a shared SQLite queue, background scheduling and automated checks belong to the full deployment.

## Install the Chinese-language Orca plugin

1. In Orca desktop 1.4.311 or newer, open **Settings → Plugins → Add plugin → From a Git URL…**. Paste `https://github.com/FromNextWorld/agent-factory-lab.git`. To pin a revision, append `#` and its 40-character commit SHA. Verify the publisher, version and commit before installing.
2. Review the source and access prompt. This is a **trusted Node worker** with your OS account's access. It requests `storage:own` for records, `workspace:read` for target selection and `agent:launch` to start an agent after explicit preview and confirmation.
3. Enable it under **Installed**. In a workspace, click the blocks icon **工厂与认知实验室** in the right sidebar. Choose **新建工单** for a job, **提出假说** for a hypothesis or **打开独立示例** for a separate fictional exercise. No npm install, server or AI credentials required for the local workflow.

Records are shared across workspaces on this Orca host. Assets are references. Approvals, receipts and counts are manual. No automatic publishing or platform verification. Use **交接摘要** for manual handoff. Optional agent startup uses your configured agent, may incur charges and confirms terminal startup only. Check actual progress yourself.

Use **Updates** to update. Export records for reference under **数据与权限** before removing the plugin via **Installed → ⋯ → Remove…**. See [Orca's installation guide](https://api.onorca.dev/docs/plugins/overview).

## How the Factory runs

![Factory workflow. A job has one current owner. Rework stays on that job. Accepted outputs and lessons can be reused.](docs/images/factory.png)

1. **Intake.** Direct work orders and tasks mirrored from a production pipeline share a queue. Every job retains its source and permission scope.
2. **Reuse.** Check the original asset, the relevant part of a Skill and the permissions of the receiving station. Track recommendations, opens and actual use separately.
3. **Dispatch.** Check dependencies and assign a single current holder. The reference setup uses Gemini for interactive planning and review, Claude for feature work, Codex for precise fixes, and DSH for eligible background tasks. These roles can be replaced.
4. **Handoff.** Pass a concise record of the goal, version, changes, first failure, checks and remaining work. Keep rework on the original order.
5. **Acceptance.** Run the agreed checks or record a human decision. Register the approved asset by reference. Record a reusable fix in the relevant Skill when a problem occurred.

A repair can end here. [Walk through a standalone repair](examples/factory-order.md). A local SQLite queue stores frequent state changes. The asset index, tool catalog and shared Skills can be versioned independently of the original media.

## Cognition Lab

This experimental workflow can submit an approved proposal to the Factory. A delivered work order establishes which version was produced. Whether this method improves outcomes remains an open question. The synthetic example illustrates the mechanics only.

![Cognition Lab. An approved hypothesis sends a work order to the Factory. The delivered version returns to the Lab for review, release authorization, observation and interpretation.](docs/images/lab.png)

[Full-size diagram](docs/images/lab.png) · [How the Lab and Factory work together](docs/architecture.md#4-认知实验室架构) · [Worked example](examples/last-stop.md)

The **Cognition Lab** records a surprising observation, proposes an explanation and tests the smallest thing that could disprove it. A person approves the experiment, reviews the final package and separately authorizes its release.

| Stage | What changes | What remains open |
| --- | --- | --- |
| Proposal | Someone describes an observation, a claim and a small test. | Spending production effort requires approval of this revision. |
| Production | One producer delivers a package and records its assets. | Release still requires review and authorization for that package and account. |
| Observation | Evidence is matched to the approved release and compared with its baseline. | Incomplete evidence stays pending. |
| Archive | The team records its interpretation, counterexamples and scope, then reads back the record. | Later evidence may qualify the conclusion without erasing its history. |

### Try an optional experiment

1. Copy the [experiment card](templates/experiment.md). Name the audience action and choose a minimum increase in advance.
2. Fill in the [work order](templates/work-order.md). Bind it to a single revision. Keep the work order closed if only the evidence write needs retrying.
3. Compare verified, distinct external participants with the median for the same account's ten preceding eligible posts. Views and likes give context. Only the agreed behavior counts.
4. Record [what to change in production and what to remember about the audience](templates/learning.md) separately.

In the fictional *Last Bus* example, four people discuss the plot against a baseline of 2.5. For a pre-agreed increase of two, the smallest passing count is five. With incomplete comment data the verdict remains pending, regardless of views. [Replay the decisions](examples/last-stop.md).

The three-attempt budget and the ten-post comparison are operating choices for this workflow. They do not establish statistical significance. The [evidence guide](docs/evidence.md) describes what can and cannot be inferred.

The root manifest and TypeScript sources form the installable plugin. The architecture, field guides and 24 reference acceptance scenarios are in Chinese. The examples use fictional data. The production server, private records, artwork, credentials and live accounts are outside this repository.

[MIT License](LICENSE) · FromNextWorld
