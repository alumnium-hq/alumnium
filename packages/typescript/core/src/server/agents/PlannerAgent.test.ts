import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { AiSdkFactory } from "../../llm/__factories__/AiSdkFactory.ts";
import { Model } from "../../Model.ts";
import type { BaseAgent } from "./BaseAgent.ts";
import { PlannerAgent } from "./PlannerAgent.ts";

describe(PlannerAgent, () => {
  describe("lessons", () => {
    it("adds learned do lessons to the instructions as hints", async () => {
      const learned = setup();
      learned.agent.setHints(lessons([["log in", ["click button 'Login'"]]]));

      const { prompt } = await invoke(learned);
      const system = systemPrompt(prompt);

      expect(system).toContain(
        `Follow these hints learned for the application:\n- When achieving "log in": plan these actions: ['click button 'Login'']`,
      );
      expect(prompt.filter(({ role }) => role !== "system")).toHaveLength(1);
      expect(system).not.toContain(
        "Outline the actions needed to achieve the following goal: log in",
      );
    });

    it("keeps examples of extra tools as examples", async () => {
      const { prompt } = await invoke(setup(["ClickTool", "UploadTool"]));

      expect(systemPrompt(prompt)).toContain(
        "Outline the actions needed to achieve the following goal: upload",
      );
    });

    it("renders lessons independently of the order they were learned in", async () => {
      const first = setup();
      first.agent.setHints(
        lessons([
          ["log in", ["click button 'Login'"]],
          ["add item", ["click button 'Add'"]],
        ]),
      );

      const second = setup();
      second.agent.setHints(
        lessons([
          ["add item", ["click button 'Add'"]],
          ["log in", ["click button 'Login'"]],
        ]),
      );

      const [firstCall, secondCall] = await Promise.all([
        invoke(first),
        invoke(second),
      ]);

      expect(firstCall.prompt).toEqual(secondCall.prompt);
      expect(firstCall.meta.lessonsHash).toBeDefined();
      expect(firstCall.meta.lessonsHash).toBe(secondCall.meta.lessonsHash);
    });

    it("changes the lessons hash when lessons change", async () => {
      const login = setup();
      login.agent.setHints(lessons([["log in", ["click button 'Login'"]]]));

      const signIn = setup();
      signIn.agent.setHints(lessons([["log in", ["click button 'Sign in'"]]]));

      const [loginCall, signInCall] = await Promise.all([
        invoke(login),
        invoke(signIn),
      ]);

      expect(loginCall.meta.lessonsHash).not.toBe(signInCall.meta.lessonsHash);
    });

    it("omits the lessons hash when nothing was learned", async () => {
      const { meta } = await invoke(setup());

      expect(meta).not.toHaveProperty("lessonsHash");
    });

    it("omits the lessons hash once lessons are cleared", async () => {
      const learned = setup();
      learned.agent.setHints(lessons([["log in", ["click button 'Login'"]]]));
      learned.agent.setHints(lessons([]));

      const [learnedCall, pristineCall] = await Promise.all([
        invoke(learned),
        invoke(setup()),
      ]);

      expect(learnedCall.meta).not.toHaveProperty("lessonsHash");
      expect(learnedCall.prompt).toEqual(pristineCall.prompt);
    });
  });
});

function lessons(
  examples: Array<[goal: string, actions: string[]]>,
): BaseAgent.Hint[] {
  return examples.map(([instruction, value]) => ({
    kind: "do",
    instruction,
    value,
  }));
}

function setup(tools = ["ClickTool"]) {
  const llm = new MockLanguageModelV4({
    doGenerate: AiSdkFactory.generateResult({
      text: JSON.stringify({
        explanation: "Click login",
        actions: ["click button 'Login'"],
      }),
    }),
  });
  const agent = new PlannerAgent(Model.parse("openai/test"), llm, tools);
  return { agent, llm };
}

async function invoke({ agent, llm }: ReturnType<typeof setup>) {
  await agent.invoke("log in", '<button id="1" name="Login" />');
  const call = llm.doGenerateCalls[0];
  if (!call) throw new Error("Planner did not call the model");
  return {
    prompt: call.prompt,
    meta: call.providerOptions?.alumnium?.meta as PlannerAgent.Meta,
  };
}

function systemPrompt(prompt: Awaited<ReturnType<typeof invoke>>["prompt"]) {
  const system = prompt.find(({ role }) => role === "system");
  if (!system || typeof system.content !== "string")
    throw new Error("Planner did not send instructions");
  return system.content;
}
