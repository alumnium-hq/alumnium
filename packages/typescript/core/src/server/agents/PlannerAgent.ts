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
import { PanToTool } from "../../tools/PanToTool.ts";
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
    lessonsHash: z.string().optional(),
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

Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<region name="Map" roledescription="map"><button name="Museum" /></region>
\`\`\`
Outline the actions needed to achieve the following goal: zoom in on the map at Lisbon
Output:
Explanation: Lisbon is not an element of the tree: it is a place drawn on the map, which the screenshot shows.
In order to zoom on it, I am going to use the zoom action on the map region and name the place.
Actions: ['zoom region "Map": "zoom in" on "Lisbon"']
`.trim();

  static readonly #PAN_TO_EXAMPLE = `
Example:
Input:
Given the following XML accessibility tree:
\`\`\`xml
<region name="Map" roledescription="map"><button name="Museum" /></region>
\`\`\`
Outline the actions needed to achieve the following goal: move the map to the museum, then to Lisbon
Output:
Explanation: In order to bring the museum pin to the center of the map, I am going to use the pan to action on the map region with the pin as its target.
Lisbon is not an element of the tree: it is a place drawn on the map, so I name it as the target.
Actions: ['pan to button "Museum" in region "Map"', 'pan to "Lisbon" in region "Map"']
`.trim();

  toolNames: string[];
  // TODO: There's a bug in Bun that results in `#extraExamples` compiled to
  // `__privateGet(this, _extraExamples)` which causes a runtime error.
  // Figure out a solution to use private fields without breaking Bun
  // compatibility.
  /** Examples of using the extra tools, which aren't learned. */
  private extraExamples = "";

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
      this.extraExamples += `\n\n${PlannerAgent.#NAVIGATE_TO_URL_EXAMPLE}`;
    }

    if (toolNames.includes(PanInDirectionTool.name)) {
      this.extraExamples += `\n\n${PlannerAgent.#PAN_IN_DIRECTION_EXAMPLE}`;
    }

    if (toolNames.includes(PanToTool.name)) {
      this.extraExamples += `\n\n${PlannerAgent.#PAN_TO_EXAMPLE}`;
    }

    if (toolNames.includes(ZoomTool.name)) {
      this.extraExamples += `\n\n${PlannerAgent.#ZOOM_EXAMPLE}`;
    }

    if (toolNames.includes(UploadTool.name)) {
      this.extraExamples += `\n\n${PlannerAgent.#UPLOAD_EXAMPLE}`;
    }

    if (
      toolNames.includes(SwitchToPreviousTabTool.name) ||
      toolNames.includes(SwitchToNextTabTool.name)
    ) {
      this.extraExamples += `\n\n${PlannerAgent.#SWITCH_TAB_EXAMPLE}`;
    }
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
