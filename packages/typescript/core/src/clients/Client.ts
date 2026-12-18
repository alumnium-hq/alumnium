import z from "zod";
import { AppId } from "../AppId.ts";
import type { Driver } from "../drivers/Driver.ts";
import { LlmUsageStats } from "../llm/llmSchema.ts";
import { Model } from "../Model.ts";
import type { Params } from "../Params.ts";
import type { ElementRef } from "../server/serverSchema.ts";
import type { ToolCall, ToolClass } from "../tools/BaseTool.ts";
import type { Data } from "./typecasting.ts";

export namespace Client {
  export interface Props {
    platform: Driver.Platform;
    driver: Driver.Kind;
    tools: Record<string, ToolClass>;
    planner: boolean | undefined;
    excludeAttributes: string[] | undefined;
    knowledge?: string | undefined;
  }

  export interface PlanActionsResult {
    explanation: string;
    steps: string[];
  }

  export interface ExecuteActionResult {
    explanation: string;
    actions: ToolCall[];
  }

  export interface FindAreaResult {
    id: number;
    explanation: string;
  }

  export type FindElementResult = ElementRef;

  export type Health = z.infer<typeof Client.Health>;

  export interface RetrieveProps {
    statement: string;
    accessibilityTree: string;
    title: string;
    url: string;
    app: AppId;
    screenshot?: string | undefined;
    params?: Params.Values | undefined;
    cache?: boolean | undefined;
  }

  export interface PlanActionsProps {
    goal: string;
    accessibilityTree: string;
    app: AppId;
    screenshot?: string | undefined;
    params?: Params.Values | undefined;
    cache?: boolean | undefined;
  }

  export interface LessonValues {
    do: string[];
    get: string;
    check: string;
    find: string;
    area: string;
  }

  export type LessonKind = keyof LessonValues;

  export type Lesson = {
    [K in LessonKind]: {
      kind: K;
      instruction: string;
      value: LessonValues[K];
    };
  }[LessonKind];

  export type AddLessonProps = Lesson & {
    app?: AppId | undefined;
    layer?: LessonLayer | undefined;
  };

  export interface ForgetLessonProps {
    kind: LessonKind;
    instruction: string;
    app?: AppId | undefined;
    layer?: LessonLayer | undefined;
  }

  export interface PurgeLayerProps {
    app?: AppId | undefined;
    layer?: LessonLayer | undefined;
  }

  export type LessonLayer = "shared" | "product" | "web" | "ios" | "android";

  export interface ExecuteActionProps {
    goal: string;
    step: string;
    accessibilityTree: string;
    app: AppId;
    screenshot?: string | undefined;
    params?: Params.Values | undefined;
    cache?: boolean | undefined;
  }

  export interface FindAreaProps {
    description: string;
    accessibilityTree: string;
    app: AppId;
  }

  export interface FindElementProps {
    description: string;
    accessibilityTree: string;
    app: AppId;
    cache?: boolean | undefined;
  }

  export interface AnalyzeChangesProps {
    beforeAccessibilityTree: string;
    beforeUrl: string;
    afterAccessibilityTree: string;
    afterUrl: string;
    beforeScreenshot?: string | undefined;
    afterScreenshot?: string | undefined;
    app: AppId;
    cache?: boolean | undefined;
  }
}

export abstract class Client {
  static Health = z.object({
    status: z.literal("healthy"),
  });

  protected platform: Driver.Platform;
  protected driver: Driver.Kind;
  protected tools: Record<string, ToolClass>;
  protected planner: boolean;
  protected excludeAttributes: string[] | undefined;
  protected knowledge: string | undefined;

  constructor(props: Client.Props) {
    this.platform = props.platform;
    this.driver = props.driver;
    this.tools = props.tools;
    this.planner = props.planner ?? true;
    this.excludeAttributes = props.excludeAttributes;
    this.knowledge = props.knowledge;
  }

  abstract getHealth(): Promise<Client.Health>;

  abstract getModel(): Promise<Model>;

  abstract quit(): Promise<void>;

  abstract planActions(
    props: Client.PlanActionsProps,
  ): Promise<Client.PlanActionsResult>;

  abstract addLesson(props: Client.AddLessonProps): Promise<void>;

  abstract forgetLesson(props: Client.ForgetLessonProps): Promise<boolean>;

  abstract purgeLayer(props: Client.PurgeLayerProps): Promise<void>;

  abstract executeAction(
    props: Client.ExecuteActionProps,
  ): Promise<Client.ExecuteActionResult>;

  abstract retrieve(props: Client.RetrieveProps): Promise<[string, Data]>;

  abstract findArea(
    props: Client.FindAreaProps,
  ): Promise<Client.FindAreaResult>;

  abstract findElement(
    props: Client.FindElementProps,
  ): Promise<Client.FindElementResult | undefined>;

  abstract saveCache(): Promise<void>;

  abstract discardCache(): Promise<void>;

  abstract getStats(): Promise<LlmUsageStats>;

  abstract analyzeChanges(props: Client.AnalyzeChangesProps): Promise<string>;
}
