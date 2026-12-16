import z from "zod";
import {
  KnowledgeLayer,
  KnowledgeRelevance,
  KnowledgeStore,
} from "@alumnium/core/agents";
import { AppId, CliCommand, Env } from "@alumnium/core/internal";

export namespace KnowledgeCommand {
  export type ListArgs = z.infer<typeof KnowledgeCommand.ListArgs>;

  export type ExplainArgs = z.infer<typeof KnowledgeCommand.ExplainArgs>;

  /** Writes a line of output. */
  export type Print = (line: string) => void;
}

/**
 * Inspects lessons taught with `Alumni.knowledge`.
 */
export abstract class KnowledgeCommand {
  static ListArgs = z.object({
    scope: z.string().optional().register(CliCommand.option, {
      name: "scope",
      syntax: "--scope <scope>",
      description:
        "Only list lessons of this scope and shared ones: a product, or an app id, host or URL",
    }),
  });

  static ExplainArgs = z.object({
    instruction: z.string().register(CliCommand.positional, {
      name: "instruction",
      syntax: "<instruction>",
      description: "Instruction to explain",
    }),

    scope: z.string().optional().register(CliCommand.option, {
      name: "scope",
      syntax: "--scope <scope>",
      description:
        "Knowledge scope to explain for: a product, or an app id, host or URL (env: ALUMNIUM_KNOWLEDGE_SCOPE)",
    }),

    app: z.string().optional().register(CliCommand.option, {
      name: "app",
      syntax: "--app <app>",
      description:
        "App id, host or URL to resolve the scope of, when no scope is given",
    }),

    platform: KnowledgeLayer.Platform.default("web").register(
      CliCommand.option,
      {
        name: "platform",
        syntax: "--platform <platform>",
        description: "Platform to explain for: web, ios or android",
      },
    ),

    kind: z
      .enum(["do", "get", "check", "find", "area"])
      .default("do")
      .register(CliCommand.option, {
        name: "kind",
        syntax: "--kind <kind>",
        description: "Kind of lessons to explain: do, get, check, find or area",
      }),
  });

  static command = CliCommand.group({
    name: "knowledge",
    description: "List, validate or explain lessons taught with `knowledge`",
    commands: [
      CliCommand.define({
        name: "list",
        description: "List persisted lessons by scope and layer",
        Args: KnowledgeCommand.ListArgs,
        action: ({ args }) =>
          KnowledgeCommand.#exit(KnowledgeCommand.list(args, console.log)),
      }),

      CliCommand.define({
        name: "validate",
        description: "Check that knowledge files and the manifest are valid",
        Args: z.object({}),
        action: () =>
          KnowledgeCommand.#exit(KnowledgeCommand.validate(console.log)),
      }),

      CliCommand.define({
        name: "explain",
        description: "Show which lessons are sent to agents for an instruction",
        Args: KnowledgeCommand.ExplainArgs,
        action: ({ args }) =>
          KnowledgeCommand.#exit(KnowledgeCommand.explain(args, console.log)),
      }),
    ],
  });

  /**
   * Lists lessons of every layer, or of the scope's layers and the shared
   * layer.
   *
   * @returns Whether it succeeded.
   */
  static async list(
    args: KnowledgeCommand.ListArgs,
    print: KnowledgeCommand.Print,
  ): Promise<boolean> {
    const store = new KnowledgeStore();
    const layers = await store.layers();
    const scope =
      args.scope && (await KnowledgeCommand.#scope(store, layers, args.scope));
    const refs = layers.filter(
      (ref) => !scope || ref.scope === null || ref.scope === scope,
    );
    if (!refs.length) {
      print(`No lessons in ${store.dir}`);
      return true;
    }

    for (const { scope, layer } of refs) {
      print(scope === null ? layer : `${scope} (${layer})`);
      const lessons = await store.layer(scope, layer);
      for (const kind of KnowledgeStore.KINDS) {
        for (const [instruction, value] of lessons[kind]) {
          print(
            `  ${kind}  ${instruction}  →  ${KnowledgeCommand.#format(value)}`,
          );
        }
      }
    }
    return true;
  }

  /**
   * Validates knowledge files and the manifest, printing each problem.
   *
   * @returns Whether the knowledge is valid.
   */
  static async validate(print: KnowledgeCommand.Print): Promise<boolean> {
    const store = new KnowledgeStore();
    const problems = await store.validate();
    if (!problems.length) {
      print(`Knowledge in ${store.dir} is valid`);
      return true;
    }
    problems.forEach((problem) => print(problem));
    return false;
  }

  /**
   * Prints the lessons of the kind that are sent to agents for the
   * instruction, with the layer each comes from.
   *
   * @returns Whether it succeeded.
   */
  static async explain(
    args: KnowledgeCommand.ExplainArgs,
    print: KnowledgeCommand.Print,
  ): Promise<boolean> {
    const store = new KnowledgeStore();
    let scope = args.scope
      ? await KnowledgeCommand.#scope(store, await store.layers(), args.scope)
      : (Env.ALUMNIUM_KNOWLEDGE_SCOPE ?? null);
    if (!scope && args.app) {
      scope = await KnowledgeCommand.#appScope(store, args.app);
    }
    if (!scope) {
      print("explain needs --scope or --app");
      return false;
    }

    const merged = new Map<string, { value: unknown; layer: string }>();
    for (const layer of KnowledgeLayer.applicable(args.platform)) {
      const lessons = await store.layer(scope, layer);
      for (const [instruction, value] of lessons[args.kind]) {
        merged.set(instruction, { value, layer });
      }
    }

    const selected = KnowledgeRelevance.select(
      merged,
      args.instruction,
      Env.ALUMNIUM_KNOWLEDGE_TOP_K,
    );
    print(
      `Scope ${scope}, platform ${args.platform}: ${selected.length} of ${merged.size} ${args.kind} lessons sent`,
    );
    for (const { instruction, value, score, exact } of selected) {
      const match = exact ? "exact" : score.toFixed(2);
      print(
        `  [${value.layer}] ${match}  ${instruction}  →  ${KnowledgeCommand.#format(value.value)}`,
      );
    }
    return true;
  }

  static async #exit(result: Promise<boolean>): Promise<void> {
    if (!(await result)) process.exit(1);
  }

  /**
   * Resolves `--scope`: a scope that has lessons as is, otherwise an app id,
   * host or URL, which is normalized and mapped through the manifest like
   * session apps, e.g. `example.com` to `example-com`.
   */
  static async #scope(
    store: KnowledgeStore,
    layers: KnowledgeStore.LayerRef[],
    value: string,
  ): Promise<string> {
    if (layers.some(({ scope }) => scope === value)) return value;
    return KnowledgeCommand.#appScope(store, value);
  }

  static async #appScope(
    store: KnowledgeStore,
    value: string,
  ): Promise<string> {
    const app = AppId.parse(value);
    return (await store.manifest()).resolve(app) ?? app;
  }

  static #format(value: unknown): string {
    return Array.isArray(value) ? value.join("; ") : String(value);
  }
}
