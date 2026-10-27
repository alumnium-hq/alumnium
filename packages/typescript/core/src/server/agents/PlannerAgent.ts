import { xxh64Str } from "@js-fns/xxhash/str";
import type { ModelMessage } from "ai";
import z from "zod";
import type { LanguageModel } from "../../llm/LanguageModel.ts";
import { loadAi } from "../../llm/loadAi.ts";
import type { Model } from "../../Model.ts";
import { Params } from "../../Params.ts";
import { pythonicFormat } from "../../pythonic/pythonicFormat.ts";
import { Telemetry } from "../../telemetry/Telemetry.ts";
import { NavigateToUrlTool } from "../../tools/NavigateToUrlTool.ts";
import { PanInDirectionTool } from "../../tools/PanInDirectionTool.ts";
import { SwitchToNextTabTool } from "../../tools/SwitchToNextTabTool.ts";
import { SwitchToPreviousTabTool } from "../../tools/SwitchToPreviousTabTool.ts";
import { UploadTool } from "../../tools/UploadTool.ts";
import { ZoomTool } from "../../tools/ZoomTool.ts";
import { BaseAgent } from "./BaseAgent.ts";

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();

export namespace PlannerAgent {
  export type Meta = z.infer<typeof PlannerAgent.Meta>;

  export type Plan = z.infer<typeof PlannerAgent.Plan>;
}

export class PlannerAgent extends BaseAgent {
  static Plan = z.object({
    explanation: z
      .string()
      .describe(
        "Explanation how the actions were determined and why they are related to the goal. " +
          "Always include the goal, actions to achieve it, and their order in the explanation.",
      ),
    actions: z
      .array(z.string())
      .describe("List of actions to achieve the goal."),
  });

  static Meta = z.object({
    kind: z.literal("planner"),
    goal: BaseAgent.Goal,
    treeXml: z.string(),
    params: z.record(z.string(), z.string()).optional(),
    examplesHash: z.string().optional(),
  });

  static readonly #NAVIGATE_TO_URL_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<link href="http://foo.bar/baz" />
\`\`\`
Outline the actions needed to achieve the following goal: open 'http://foo.bar/baz/123' URL
Output:
Explanation: In order to open URL, I am going to directly navigate to the requested URL.
Actions: ['navigate to "http://foo.bar/baz/123" URL']
`.trim();

  static readonly #SWITCH_TAB_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<RootWebArea id=1 focusable focused url="about:blank" />
\`\`\`
Outline the actions needed to achieve the following goal: switch to <previous|next> browser tab
Output:
Explanation: In order to switch to the <previous|next> browser tab, I am going to use the switch tab action.
Actions: ['switch to the <previous|next> browser tab']
`.trim();

  static readonly #UPLOAD_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<button name="Choose File" />
\`\`\`
Outline the actions needed to achieve the following goal: upload '/tmp/test.txt', '/tmp/image.png'
Output:
Explanation: In order to upload the file, I am going to use the upload action on the file input button.
I don't need to click the button first, as the upload action will handle that.
Actions: ['upload ["/tmp/test.txt", "/tmp/image.png"] to button "Choose File"']
`.trim();

  static readonly #PAN_IN_DIRECTION_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<region name="Map" roledescription="map" />
\`\`\`
Outline the actions needed to achieve the following goal: pan the map to the right by dragging it
Output:
Explanation: In order to pan the map, I am going to use the pan in direction action on the map region.
A map is panned by dragging it, so I don't use drag and drop: it needs an element to drop onto.
I keep the words of the goal for the direction.
Actions: ['pan in direction region "Map": "pan the map to the right"']
`.trim();

  static readonly #ZOOM_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<region name="Map" roledescription="map" />
\`\`\`
Outline the actions needed to achieve the following goal: zoom out the map twice by scrolling down over it with the mouse wheel
Output:
Explanation: In order to zoom the map, I am going to use the zoom action on the map region, once for each time.
Scrolling over a map zooms it, so I don't use the scroll action: it is for scrolling pages and lists.
Actions: ['zoom region "Map": "zoom out"', 'zoom region "Map": "zoom out"']
`.trim();

  toolNames: string[];
  // TODO: There's a bug in Bun that results in `#baseExamples` compiled to
  // `__privateGet(this, _baseExamples)` which causes a runtime error.
  // Figure out a solution to use private fields without breaking Bun
  // compatibility.
  private baseExamples = "";
  private extraExamples = "";
  private learnedExamples = new Map<string, string[]>();
  private learnedExamplesHash: string | undefined;

  constructor(model: Model, llm: LanguageModel, toolNames: string[]) {
    super(model, llm);

    // Convert tool class names to human-readable names
    // E.g., "NavigateToUrlTool" -> "navigate to url"
    this.toolNames = toolNames.map((tool) =>
      tool
        .replace(/(?<!^)(?=[A-Z])/g, " ")
        .toLowerCase()
        .replace(" tool", ""),
    );

    if (toolNames.includes(NavigateToUrlTool.name)) {
      this.baseExamples += `\n\n${PlannerAgent.#NAVIGATE_TO_URL_EXAMPLE}`;
    }

    if (toolNames.includes(PanInDirectionTool.name)) {
      this.baseExamples += `\n\n${PlannerAgent.#PAN_IN_DIRECTION_EXAMPLE}`;
    }

    if (toolNames.includes(ZoomTool.name)) {
      this.baseExamples += `\n\n${PlannerAgent.#ZOOM_EXAMPLE}`;
    }

    if (toolNames.includes(UploadTool.name)) {
      this.baseExamples += `\n\n${PlannerAgent.#UPLOAD_EXAMPLE}`;
    }

    if (
      toolNames.includes(SwitchToPreviousTabTool.name) ||
      toolNames.includes(SwitchToNextTabTool.name)
    ) {
      this.baseExamples += `\n\n${PlannerAgent.#SWITCH_TAB_EXAMPLE}`;
    }

    this.extraExamples = this.baseExamples;
  }

  clearExamples(): void {
    this.learnedExamples.clear();
    this.#renderExamples();
    logger.info("Examples cleared.");
  }

  addExample(goal: string, actions: string[]) {
    logger.info("Adding example:");
    logger.debug(`  -> Goal: ${goal}`);
    logger.debug(`  -> Actions: ${actions.join(", ")}`);

    this.learnedExamples.set(goal, actions);
    this.#renderExamples();

    logger.info("Example added.");
  }

  /** Replaces all learned examples. */
  setExamples(examples: Iterable<[goal: string, actions: string[]]>): void {
    this.learnedExamples = new Map(examples);
    this.#renderExamples();
  }

  /**
   * Renders learned examples sorted by goal, so the prompt (and the cache keys
   * derived from it) doesn't depend on the order examples were added in.
   * Re-learning a goal replaces its previous example.
   */
  #renderExamples(): void {
    const learned = [...this.learnedExamples]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([goal, actions]) => PlannerAgent.#formatExample(goal, actions))
      .join("\n\n");

    this.extraExamples = learned
      ? `${this.baseExamples}\n\n${learned}`
      : this.baseExamples;
    this.learnedExamplesHash = learned ? xxh64Str(learned) : undefined;
  }

  static #formatExample(goal: string, actions: string[]): string {
    const actionsStr = actions.map((a) => `'${a}'`).join(", ");
    return `Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
\`\`\`
Outline the actions needed to achieve the following goal: ${goal}
Output:
Explanation: To achieve the goal, the following actions will be performed: ${actions.join(", ")}.
Actions: [${actionsStr}]`.trim();
  }

  /**
   * Plan actions to achieve a goal.
   *
   * @param goal The goal to achieve
   * @param treeXml The accessibility tree XML
   * @param screenshot An optional base64-encoded PNG of the current view
   * @returns A tuple of (explanation, actions) where explanation describes
   *   the reasoning and actions is the list of steps to achieve the goal.
   */
  @span("agent.invoke", { "agent.kind": "planner" })
  async invoke(
    goal: string,
    treeXml: string,
    screenshot?: string,
    params?: Params.Values,
    cache?: boolean,
  ): Promise<[string, string[]]> {
    const { Output } = await loadAi();
    logger.info("Starting planning:");
    this.logData(logger, "in", {
      Goal: goal,
      "Accessibility tree": this.debugLogTreeDetail(treeXml),
    });

    const meta: PlannerAgent.Meta = {
      kind: "planner",
      goal: goal as BaseAgent.Goal,
      treeXml,
      ...(params && Object.keys(params).length ? { params } : {}),
      ...(this.learnedExamplesHash
        ? { examplesHash: this.learnedExamplesHash }
        : {}),
    };

    const prompt = pythonicFormat(this.prompts.user, {
      goal: Params.substitute(goal, params),
      accessibility_tree: treeXml,
    });
    const content: Extract<ModelMessage, { role: "user" }>["content"] =
      screenshot
        ? [
            { type: "text", text: prompt },
            { type: "file", mediaType: "image/png", data: screenshot },
          ]
        : prompt;

    const result = await this.invokeModel({
      instructions: pythonicFormat(this.prompts.system, {
        tools: this.toolNames.join(", "),
        extra_examples: this.extraExamples,
      }),
      messages: [{ role: "user", content }],
      output: Output.object({ schema: PlannerAgent.Plan }),
      meta,
      cache,
    });

    const structured = result.structured as PlannerAgent.Plan;
    this.logData(logger, "out", {
      Result: structured,
      Usage: result.usage,
    });

    return [
      structured.explanation,
      structured.actions.filter((action) => action),
    ];
  }
}
