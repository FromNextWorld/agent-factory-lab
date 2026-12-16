# Agent Factory & Cognition Lab

[中文](README.md) · [Worked example](examples/last-stop.md) · [Architecture](docs/architecture.md) · [Acceptance checks](docs/acceptance.md)

**What did the team ship? What did the audience do?** Each question has its own record, owner and evidence.

The **Factory** turns an approved proposal into one work order with a responsible producer. It returns a reviewed artifact, a version and reproducible checks. The **Cognition Lab** records a surprising observation, proposes an explanation and tests the smallest thing that could disprove it. A person approves the experiment, reviews the final package and separately authorizes its release.

| Stage | What changes | What remains open |
| --- | --- | --- |
| Proposal | Someone describes an observation, a claim and a small test. | Spending production effort requires approval of this revision. |
| Production | One producer delivers a package and records its assets. | Release still requires review and authorization for that package and account. |
| Observation | Evidence is matched to the approved release and compared with its baseline. | Incomplete evidence stays pending. |
| Archive | The team records its interpretation, counterexamples and scope, then reads back the record. | Later evidence may qualify the conclusion without erasing its history. |

### Try it without a server

1. Copy the [experiment card](templates/experiment.md). Name the audience action and choose a minimum increase in advance.
2. Fill in the [work order](templates/work-order.md). Bind it to a single revision. Keep the work order closed if only the evidence write needs retrying.
3. Compare verified, distinct external participants with the median for the same account's ten preceding eligible posts. Views and likes give context. Only the agreed behavior counts.
4. Record [what to change in production and what to remember about the audience](templates/learning.md) separately.

In the fictional *Last Bus* example, four people discuss the plot against a baseline of 2.5. For a pre-agreed increase of two, the smallest passing count is five. With incomplete comment data the verdict remains pending, regardless of views. [Replay the decisions](examples/last-stop.md).

The three-attempt budget and the ten-post comparison are operating choices for this workflow. They do not establish statistical significance. The [evidence guide](docs/evidence.md) describes what can and cannot be inferred.

This is an open architecture kit in Markdown and Mermaid. The detailed field guides are in Chinese. All examples are fictional. The production server, private records, artwork, credentials and live accounts are outside this repository.

[MIT License](LICENSE) · FromNextWorld
