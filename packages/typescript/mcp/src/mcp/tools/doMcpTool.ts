import z from "zod";
import {
  ClickTool,
  DragAndDropTool,
  DragSliderTool,
  ExecuteJavascriptTool,
  HoverTool,
  NavigateBackTool,
  NavigateToUrlTool,
  PanInDirectionTool,
  PanToTool,
  PressKeyTool,
  PrintToPdfTool,
  ScrollInDirectionTool,
  ScrollTool,
  TypeTool,
  UploadTool,
  ZoomTool,
} from "@alumnium/core";
import { McpArtifactsStore } from "../McpArtifactsStore.ts";
import { McpState } from "../McpState.ts";
import { McpParams } from "./McpParams.ts";
import { McpTool } from "./McpTool.ts";

/**
 * @internal
 * Agent tools available to the MCP's `do` command (matches handlers.ts extra_tools + common driver tools).
 */
const MCPS_DO_TOOLS = [
  ClickTool,
  DragAndDropTool,
  DragSliderTool,
  ExecuteJavascriptTool,
  HoverTool,
  NavigateBackTool,
  NavigateToUrlTool,
  PanInDirectionTool,
  PanToTool,
  PressKeyTool,
  PrintToPdfTool,
  ScrollInDirectionTool,
  ScrollTool,
  TypeTool,
  UploadTool,
  ZoomTool,
];

/**
 * @internal
 * Generate comma-separated action list from tool class names.
 */
function getDoToolActions(): string {
  const actions: string[] = [];
  for (const tool of MCPS_DO_TOOLS) {
    // Convert ClickTool -> click, NavigateToUrlTool -> navigate to url
    const name = tool.name.replace("Tool", "");
    // Insert spaces before capital letters and lowercase
    const action = name
      .replace(/([A-Z])/g, " $1")
      .trim()
      .toLowerCase();
    actions.push(action);
  }
  return actions.join(", ");
}

/**
 * Execute Alumni.do().
 */
export const doMcpTool = McpTool.define("do", {
  description:
    "Execute a goal using natural language (e.g., 'click login button', 'fill out the form'). Alumnium will plan and execute the necessary steps. " +
    `Supported actions: ${getDoToolActions()}. ` +
    "Set vision=true to use a screenshot alongside the accessibility tree when controls are distinguishable by appearance. " +
    "IMPORTANT: Each call operates on the CURRENT PAGE state only. For multi-page workflows, issue separate calls (e.g., first 'navigate to URL', then 'search for X' as a separate call after page loads). " +
    "On web pages, Alumnium can interact with elements outside the viewport. On native apps, use scroll in direction to reveal controls missing from the current accessibility tree. " +
    "To move or zoom a map on a web page, use pan in direction, pan to and zoom: scrolling a map zooms it. To zoom on a pin or a place, name it in every zoom call, one zoom per call: 'zoom in on the map at Los Angeles', repeated until the map is close enough. Don't ask to click the map's zoom buttons for that: they zoom on the center of the map and lose the place. Set vision=true to zoom on or pan to a place that is not an element, such as a city. Pan to a pin or a place by its name, not by a direction: a pin can be outside the visible map. If a place leaves the view, ask to zoom out on the map, then pan to it again. " +
    McpParams.DESCRIPTION,

  inputSchema: z.object({
    id: z.string().describe("Driver ID from start"),

    goal: z
      .string()
      .describe(
        "Natural language description of what to do on the current page. Alumnium sees only this goal, not your task or earlier calls, so include any constraint on how to do it (e.g. 'without clicking any button'). Do NOT combine actions that span multiple pages in a single goal.",
      ),

    vision: z
      .boolean()
      .default(false)
      .describe(
        "Use a screenshot to distinguish controls by their appearance, or to find a place on a map or canvas that is not an element",
      ),

    params: McpParams.input(
      `goal 'type {email} in the email field' with params {"email": "grace@example.com"}`,
    ),

    step: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        "Number of the test step this action belongs to, or 0 for setup before the first step. Not used by Alumnium; recorded in the tool call so callers can attribute it.",
      ),

    attempt: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Attempt number: 1 for a new action, 2 and up when retrying the same action. Not used by Alumnium; recorded in the tool call so callers can group retries.",
      ),
  }),

  async execute(input, { logger, cache }) {
    const { id, goal, vision, params } = input;
    McpParams.validate(goal, params, "goal");

    const al = McpState.getDriverAlumni(id);
    const { steps, explanation, changes } = await al.do(goal, {
      vision,
      params,
      cache,
    });

    logger.debug(`Completed with ${steps.length} steps`);
    await McpArtifactsStore.saveScreenshot({ id, description: goal });

    // Build structured response
    const performedSteps = steps.map((step) => ({
      name: step.name,
      tools: step.tools,
    }));

    const response = Object.assign(
      { explanation, performed_steps: performedSteps },
      changes ? { changes } : {},
    );

    return [{ type: "text", text: JSON.stringify(response, null, 2) }];
  },
});

export function getDoMcpInputSchema(requireStep: boolean) {
  return requireStep
    ? doMcpTool.inputSchema.required({ step: true, attempt: true })
    : doMcpTool.inputSchema;
}
