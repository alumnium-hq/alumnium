---
title: Alumnium with Codex tops Online-Mind2Web with 96%
pubDate: 2026-12-15
description: With Alumnium as its browser harness, Codex completes 288 of 300 Online-Mind2Web tasks across 136 live websites, the top score on the benchmark, ahead of OpenAI Operator and every other solution.
author:
  name: Alex Rodionov
  image: alex_rodionov.jpeg
tags:
  - benchmark
  - mcp
  - selenium
---

In March we showed that [Alumnium is SOTA with 98.5% on WebVoyager][1] with Claude Code and Selenium. At the end of that post we promised to try something harder: [Online-Mind2Web][2].

Today we're publishing the results. Codex, using nothing but Alumnium MCP, completes **288 of 300 tasks (96.0%)**. That makes Alumnium the best open-source browser harness on the benchmark, and the top score overall, ahead of Hark, ACT-2, OpenAI Operator, and Microsoft's Webwright, the previous best open-source solution.

![Online-Mind2Web benchmark results](../../assets/online-mind2web-results.svg)

As before, we publish everything. The full benchmark runner is in our [Online-Mind2Web repository][3]. Every attempt, with its prompt, Codex session, screenshots and judge verdicts, is browsable at [online-mind2web.alumnium.ai][4].

## Why Online-Mind2Web

WebVoyager was a good first test, but it has limits, fixed in Online-Mind2Web benchmark.

**It covers far more of the web.** WebVoyager's 643 tasks come from just 15 websites. Online-Mind2Web has 300 tasks across **136 websites**: retailers, airlines, government services, real estate, recipes, sports, car rentals, ticketing and more.

**The agent has to do the work, not just report the answer.** WebVoyager asks the agent for an answer and checks the answer. Online-Mind2Web's evaluator, WebJudge, never sees the agent's answer. It sees only the actions the agent took and the screenshots along the way, and decides whether those actions complete the task. The leaderboard rules state this explicitly: _"Include only factual actions, not agent outputs"_. An agent that typed everything into a search box, or claimed to have found a result, fails. To pass a task like _"Search for 3 bedroom condos with 2+ bathrooms within $1500–$2500 range in NYC"_ on apartments.com, the agent has to actually set the property type, bedroom, bathroom and price filters, and leave visible proof of each one. Shortcuts that work on WebVoyager don't work here, which makes the benchmark considerably harder.

We took the strict reading of that rule. Codex's final answer is **never shown to the judge**. WebJudge sees only executed browser actions and screenshots.

## Architecture

The design is the same as for WebVoyager, with one change: this time the main agent is **Codex** instead of Claude Code, simply because we wanted to try something different.

To recap the idea: there are two common ways to build a web agent. One is a dedicated, autonomous browser agent, a black box that takes a goal and returns a result. The other gives a general-purpose agent raw browser primitives (click, type, navigate) through something like Playwright MCP.

Alumnium sits in between. A general-purpose agent plans and reasons about the task. Alumnium MCP gives it a few high-level tools (`do`, `get`, `check`) that turn _"filter by 3 bedrooms"_ into the right clicks on the current page using its own low-tier model. The main agent sends a goal in plain language and gets back a short description of what changed. All the browser detail stays inside Alumnium.

When Alumnium's model struggles with an unusual page, the agent isn't stuck. Alumnium MCP also has a [direct mode][5], which gives the agent raw access to the browser: it reads the accessibility tree itself and calls individual actions such as `click`, `type` and `drag_slider`. The frontier model takes over the hard part, at the cost of more context.

![Architecture diagram](../../assets/online-mind2web-architecture.svg)

### Rules

**Codex can only use Alumnium MCP.** It runs in an empty workspace with its user configuration ignored. Shell access, web search, plugins and every built-in tool are disabled. Alumnium MCP is the only MCP server. Codex can't read the page with `curl`, look up the answer online, or write a script. The only way it can affect the world is by asking Alumnium to do something in the browser.

**Evidence is built from what happened, not from what Codex says happened.** A recorder inside the MCP server saves a screenshot and the page state after every call. After the run, an exporter matches that call ledger against the Codex transcript and writes the trajectory in WebJudge's input format. Only executed actions and their screenshots go in.

**The judge is unmodified.** WebJudge is the upstream script, pinned and checksummed, with its published prompts, image selection and threshold. The judge's reasoning for every verdict is published alongside the runs.

**The prompt stays simple.** It has the task text, the starting URL and generic instructions on being a web agent, such as keeping every requested filter applied, checking the order of results, declining tracking consent, respecting CAPTCHAs and stopping before payments. There are no site-specific hints.

### Setup

| Component | Configuration |
| --- | --- |
| Main agent | Codex with `gpt-5.6-sol`, low reasoning |
| Browser tools | [Alumnium MCP][6] with `gpt-5.6-luna`, low reasoning |
| Browser | Chrome, 1280 × 960, fresh profile, driven by [Selenium][7], [Playwright][8], or [CloakBrowser][9] for bot-protected sites |
| Judge | WebJudge with the pinned upstream prompts, `gpt-6-luna`, medium reasoning |
| Limits | 20 minutes and 100 browser actions per attempt |

## Results

| Difficulty | Tasks | Passed | Pass rate |
| --- | ---: | ---: | ---: |
| Easy | 80 | 80 | 100.0% |
| Medium | 141 | 134 | 95.0% |
| Hard | 79 | 74 | 93.7% |
| **All** | **300** | **288** | **96.0%** |

For comparison, here are the current [Online-Mind2Web leaderboard][10] auto-evaluation results:

| Agent | Organization | Open-source | Success rate |
| --- | --- | :---: | ---: |
| **Alumnium + Codex** | **Alumnium** | **✓** | **96.0%** |
| Hark | Hark | | 95.3% |
| ACT-2 | Enhans | | 92.3% |
| Navigator n1.5 | Yutori | | 87.9% |
| Webwright | Microsoft | ✓ | 86.7% |
| MolmoWeb2 | Allen AI | ✓ | 75.3% |
| Operator | OpenAI | | 58.3% |

Alumnium is the highest-scoring open-source solution, ahead of Webwright by more than 9 points. It is also ahead of every proprietary agent, including Hark at 95.3%. Note that Hark and Yutori's Navigator submitted a final response to the judge along with their actions. Our runs didn't.

### How to read this number

We want this result to be easy to check, so here is exactly how it was produced:

- **It's a best-of-retries rate.** Each task had a fixed schedule of few browser/WebJudge attempts, and stopped at the first attempt it passed.
- **13 tasks use updated text.** As published, they can't be completed on today's websites (for example, the product, event or filter no longer exists), or WebJudge can't verify them (for example, completing them requires a real purchase). Each update is a minimal change, proposed upstream in [its own issue][11].
- **It's an automatic evaluation score.** The leaderboard has separate Human Evaluation and Auto Evaluation tables. Our score comes from WebJudge, so we compare it only with the Auto Evaluation results, not with scores graded by human annotators.
- **It's not independently verified yet.** We're [working][12] on submitting the trajectories to the [official Online-Mind2Web leaderboard][10], so the benchmark authors can verify the result.

### Where it failed

Of the 12 failed tasks, three are on healthline.com, where the requested article or recipe doesn't quite exist in the form the task asks for. One was blocked by "Press & Hold" human verification on target.com. The rest are honest misses: a filter that was stricter or looser than requested (3+ bedrooms instead of exactly 3), a canvas-only meme editor on Imgur, a chess puzzle that wasn't solved on screen. The [repository README][3] lists each failure with WebJudge's reasoning.

## What we fixed in Alumnium

A benchmark across 136 live websites is a great bug finder. Every failed attempt was reviewed, and when the cause was in Alumnium rather than in the task or the website, we fixed it in Alumnium itself and released it, rather than patching the benchmark runner. These fixes ship to every Alumnium user in the next release:

- Scroll elements into view instantly ([06bb17c][13]).
- Make slider dragging reliable across sites ([0f34a24][14]).
- Support Home, End, Page Up and Page Down keys ([3836342][15]).
- Synchronize correctly with lazy iframes ([d7acd58][16]).
- Skip resources preloaded before page synchronization starts ([57023dd][17]).

## Selenium, again

Of the 288 passed tasks, **205 (71%) were completed with plain Selenium**, the same twenty-year-old WebDriver stack that runs in countless CI pipelines. Another 53 were on bot-protected sites, which needed a stealth Chromium build to get past the bot wall at all. The remaining 30 passed on a Playwright fallback attempt.

As with WebVoyager, the browser layer turned out to matter much less than people assume. You don't need Playwright or a custom browser engine to solve hard, multi-step tasks on the live web. What you need is an agent that understands the page, and that's the layer Alumnium adds on top of whatever driver you already use.

## Open-source, all the way down

We think benchmark results are only worth as much as the ability to check them. So:

- **All code is open.** The [benchmark runner][3] runs the campaigns, controls Codex, records evidence, exports trajectories and runs WebJudge. Every attempt is sealed with file checksums and records the exact Git revision it ran with, and a guard refuses to start if the browser, model or settings drift from the approved configuration.
- **All runs are public.** Every attempt's Codex session, screenshot timeline, judge requests and verdicts are at [online-mind2web.alumnium.ai][4].
- **We fix the benchmark upstream instead of patching it privately.** While running Online-Mind2Web, we [filed 15 issues][11] with the benchmark authors. One of them helped [move WebJudge off the retiring o4-mini model][18]. The others cover tasks that are outdated or impossible on today's websites, each with a proposed minimal fix. Live-web benchmarks degrade as websites change, and we'd rather the next team benefit from these fixes than rediscover them.

## What's next

We're confident in Alumnium's web capabilities, so next we're focusing on mobile benchmarks. Stay tuned!

In the meantime, you can try the same setup yourself. Add [Alumnium MCP][6] to Codex, Claude Code or any other agent, and give it a website.

[1]: /blog/webvoyager-benchmark
[2]: https://github.com/OSU-NLP-Group/Online-Mind2Web
[3]: https://github.com/alumnium-hq/Online-Mind2Web
[4]: https://online-mind2web.alumnium.ai
[5]: /docs/mcp/direct-mode
[6]: /docs/mcp/overview
[7]: https://www.selenium.dev
[8]: https://playwright.dev
[9]: https://github.com/CloakHQ/cloakbrowser
[10]: https://huggingface.co/spaces/osunlp/Online_Mind2Web_Leaderboard
[11]: https://github.com/OSU-NLP-Group/Online-Mind2Web/issues?q=is%3Aissue+author%3Ap0deje
[12]: https://github.com/OSU-NLP-Group/Online-Mind2Web/issues/39
[13]: https://github.com/alumnium-hq/alumnium/commit/06bb17c129e1922e46c5ce708aa992303e50ebd8
[14]: https://github.com/alumnium-hq/alumnium/commit/0f34a24617bfa99253bd7bc680678e170dcd0b88
[15]: https://github.com/alumnium-hq/alumnium/commit/383634248a368b34aa6ac0adf8a0129fc9681a76
[16]: https://github.com/alumnium-hq/alumnium/commit/d7acd585a5d7f2d49c147142f584a7bcf029930f
[17]: https://github.com/alumnium-hq/alumnium/commit/57023dd9600df976f2eb6d0d61c354bf4d4c0711
[18]: https://github.com/OSU-NLP-Group/Online-Mind2Web/issues/22
