import type { ModelMessage } from "ai";
import z from "zod";
import type { LanguageModel } from "../../llm/LanguageModel.ts";
import type { Model } from "../../Model.ts";
import { pythonicFormat } from "../../pythonic/pythonicFormat.ts";
import { Telemetry } from "../../telemetry/Telemetry.ts";
import { BaseAgent } from "./BaseAgent.ts";

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();

export namespace ChangesAnalyzerAgent {
  export type Meta = z.infer<typeof ChangesAnalyzerAgent.Meta>;
  export interface Screenshots {
    before: string;
    after: string;
  }
}

export class ChangesAnalyzerAgent extends BaseAgent {
  static Meta = z.object({
    kind: z.literal("changes-analyzer"),
  });

  static readonly EXCLUDE_ATTRIBUTES = new Set(["id"]);
  constructor(model: Model, llm: LanguageModel) {
    super(model, llm);
  }

  @span("agent.invoke", { "agent.kind": "changes-analyzer" })
  async invoke(
    diff: string,
    cache?: boolean,
    screenshots?: ChangesAnalyzerAgent.Screenshots,
  ): Promise<string> {
    logger.info("Starting changes analysis:");
    logger.debug(this.formatLog("in", "Diff"), { detail: diff });

    const meta: ChangesAnalyzerAgent.Meta = {
      kind: "changes-analyzer",
    };

    const prompt = pythonicFormat(this.prompts.user, { diff });
    const input: Extract<ModelMessage, { role: "user" }>["content"] =
      screenshots
        ? [
            { type: "text", text: prompt },
            { type: "text", text: "Screenshot before:" },
            { type: "file", mediaType: "image/png", data: screenshots.before },
            { type: "text", text: "Screenshot after:" },
            { type: "file", mediaType: "image/png", data: screenshots.after },
          ]
        : prompt;

    const response = await this.invokeModel({
      instructions: this.prompts.system,
      messages: [{ role: "user", content: input }],
      meta,
      cache,
    });

    const content = response.content.replaceAll("\n\n", " ");

    this.logData(logger, "out", {
      Result: content,
      Usage: response.usage,
    });

    return content;
  }
}
