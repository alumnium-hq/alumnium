import type { MapView } from "../drivers/MapState.ts";

export interface DoStep {
  name: string;
  tools: string[];
}

export interface DoResult {
  explanation: string;
  steps: DoStep[];
  changes: string;
  /** What the map on screen shows after the actions, when there is a map. */
  map?: MapView;
}
