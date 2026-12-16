import { AppId } from "../AppId.ts";
import type { Client } from "../clients/Client.ts";
import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { Telemetry } from "../telemetry/Telemetry.ts";
import type { Tracer } from "../telemetry/Tracer.ts";

const { tracer } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();

export namespace Knowledge {
  export type Platform = "web" | "ios" | "android";

  export interface Layered {
    do: Knowledge["do"];
    get: Knowledge["get"];
    check: Knowledge["check"];
    find: Knowledge["find"];
    area: Knowledge["area"];
    forget: Knowledge["forget"];
    purge: Knowledge["purge"];
  }

  export interface Layers extends Layered {
    on(platform: Platform): Layered;
    shared(): Layered;
  }

  export interface Scoped extends Layers {
    app(app: string): Layers;
  }
}

export class Knowledge {
  #client: Client;
  #driver: BaseDriver;
  #layer: Client.LessonLayer;
  #app: AppId | undefined;

  static scoped(client: Client, driver: BaseDriver): Knowledge.Scoped {
    const layers = (app?: AppId): Knowledge.Layers => {
      const layered = (layer: Client.LessonLayer) =>
        new Knowledge(client, driver, layer, app).#layered();
      return {
        ...layered("product"),
        on: (platform: Knowledge.Platform) => layered(platform),
        shared: () => layered("shared"),
      };
    };
    return { ...layers(), app: (app: string) => layers(AppId.parse(app)) };
  }

  constructor(
    client: Client,
    driver: BaseDriver,
    layer: Client.LessonLayer = "product",
    app?: AppId,
  ) {
    this.#client = client;
    this.#driver = driver;
    this.#layer = layer;
    this.#app = app;
  }

  /**
   * Teaches the actions to perform to achieve the goal with `do()`.
   *
   * @param goal Goal in the same format as in `do()`.
   * @param actions Actions to achieve the goal.
   */
  @span("alumni.knowledge.learn", spanAttrs("do"))
  async do(goal: string, actions: string[]): Promise<void> {
    return this.#addLesson({ kind: "do", instruction: goal, value: actions });
  }

  /**
   * Teaches how to retrieve the data with `get()`.
   *
   * @param data Data in the same format as in `get()`.
   * @param hint How to retrieve it, e.g. which element holds it.
   */
  @span("alumni.knowledge.learn", spanAttrs("get"))
  get(data: string, hint: string): Promise<void> {
    return this.#addLesson({ kind: "get", instruction: data, value: hint });
  }

  /**
   * Teaches how to verify the statement with `check()`.
   *
   * @param statement Statement in the same format as in `check()`.
   * @param hint How to verify it, e.g. what makes it true.
   */
  @span("alumni.knowledge.learn", spanAttrs("check"))
  check(statement: string, hint: string): Promise<void> {
    return this.#addLesson({
      kind: "check",
      instruction: statement,
      value: hint,
    });
  }

  /**
   * Teaches how to locate the element with `find()`.
   *
   * @param description Description in the same format as in `find()`.
   * @param hint How to locate it, e.g. its role and name.
   */
  @span("alumni.knowledge.learn", spanAttrs("find"))
  find(description: string, hint: string): Promise<void> {
    return this.#addLesson({
      kind: "find",
      instruction: description,
      value: hint,
    });
  }

  /**
   * Teaches how to identify the area with `area()`.
   *
   * @param description Description in the same format as in `area()`.
   * @param hint How to identify it, e.g. its container and heading.
   */
  @span("alumni.knowledge.learn", spanAttrs("area"))
  area(description: string, hint: string): Promise<void> {
    return this.#addLesson({
      kind: "area",
      instruction: description,
      value: hint,
    });
  }

  /**
   * Forgets the lesson for the instruction in this layer, learned in this or
   * an earlier session.
   *
   * @returns Whether a lesson was forgotten.
   */
  @span("alumni.knowledge.forget", { "alumni.flavor": "alumni" })
  async forget(kind: Client.LessonKind, instruction: string): Promise<boolean> {
    return this.#client.forgetLesson({
      kind,
      instruction,
      app: await this.#appId(),
      layer: this.#layer,
    });
  }

  /**
   * Deletes every persisted lesson in this layer of the knowledge scope, so
   * no later session uses them, along with the ones taught in this session.
   */
  @span("alumni.knowledge.purge", { "alumni.flavor": "alumni" })
  async purge(): Promise<void> {
    return this.#client.purgeLayer({
      app: await this.#appId(),
      layer: this.#layer,
    });
  }

  #layered(): Knowledge.Layered {
    return {
      do: this.do.bind(this),
      get: this.get.bind(this),
      check: this.check.bind(this),
      find: this.find.bind(this),
      area: this.area.bind(this),
      forget: this.forget.bind(this),
      purge: this.purge.bind(this),
    };
  }

  async #addLesson(lesson: Client.Lesson): Promise<void> {
    return this.#client.addLesson({
      ...lesson,
      app: await this.#appId(),
      layer: this.#layer,
    });
  }

  async #appId(): Promise<AppId> {
    return this.#app ?? (await this.#driver.app());
  }
}

function spanAttrs(
  kind: Tracer.SpansAlumni["alumni.knowledge.learn"]["Attrs"]["alumni.knowledge.kind"],
) {
  return (): Tracer.SpansAlumni["alumni.knowledge.learn"]["Attrs"] => ({
    "alumni.flavor": "alumni",
    "alumni.knowledge.kind": kind,
  });
}
