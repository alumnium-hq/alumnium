import z from "zod";
import type { Driver } from "../../drivers/Driver.ts";

export namespace KnowledgeLayer {
  export type Platform = z.infer<typeof KnowledgeLayer.Platform>;

  export type Layer = z.infer<typeof KnowledgeLayer.Layer>;
}

export abstract class KnowledgeLayer {
  static Platform = z.enum(["web", "ios", "android"]);

  static Layer = z.enum(["shared", "product", "web", "ios", "android"]);

  static PRECEDENCE: readonly KnowledgeLayer.Layer[] = [
    "shared",
    "product",
    "web",
    "ios",
    "android",
  ];

  static DEFAULT: KnowledgeLayer.Layer = "product";

  static platform(platform: Driver.Platform): KnowledgeLayer.Platform {
    return platform === "chromium" || platform === "firefox" ? "web" : platform;
  }

  static applicable(platform: KnowledgeLayer.Platform): KnowledgeLayer.Layer[] {
    return ["shared", "product", platform];
  }

  static isPlatform(
    layer: KnowledgeLayer.Layer,
  ): layer is KnowledgeLayer.Platform {
    return layer !== "shared" && layer !== "product";
  }
}
