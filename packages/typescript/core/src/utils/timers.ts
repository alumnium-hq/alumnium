import type { TimerOptions } from "node:timers";
import { setTimeout } from "node:timers/promises";

export function sleep(ms: number, options?: TimerOptions): Promise<void> {
  return setTimeout(ms, undefined, options);
}
