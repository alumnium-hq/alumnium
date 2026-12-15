---
title: Benchmarks
description: Alumnium results on public web agent benchmarks
---

Alumnium is evaluated on public live-web benchmarks using [Alumnium MCP](/docs/mcp/overview) as the only tool of a general-purpose agent. All code and runs are published.

| Benchmark | Tasks | Websites | Main agent | Alumnium model | Pass rate |
| --- | ---: | ---: | --- | --- | ---: |
| [Online-Mind2Web](#online-mind2web) | 300 | 136 | Codex (GPT-5.6 Sol) | GPT-5.6 Luna | **96.0%** |
| [WebVoyager](#webvoyager) | 610 | 15 | Claude Code (Sonnet 4.6) | GPT-5 Nano | **98.5%** |

## Online-Mind2Web

288 of 300 tasks passed, the top auto-evaluation score on the [leaderboard](https://huggingface.co/spaces/osunlp/Online_Mind2Web_Leaderboard) at December 2026.

- Post: [Alumnium with Codex tops Online-Mind2Web with 96%](/blog/online-mind2web-benchmark)
- Runner: [alumnium-hq/Online-Mind2Web](https://github.com/alumnium-hq/Online-Mind2Web)
- Runs: [online-mind2web.alumnium.ai](https://online-mind2web.alumnium.ai)

## WebVoyager

98.5% on 610 tasks, the top score on the [leaderboard](https://leaderboard.steel.dev/leaderboards/webvoyager/) at March 2026.

- Post: [Alumnium is SOTA on WebVoyager](/blog/webvoyager-benchmark)
- Runner: [alumnium-hq/WebVoyager](https://github.com/alumnium-hq/WebVoyager)
- Runs: [webvoyager.alumnium.ai](https://webvoyager.alumnium.ai)
