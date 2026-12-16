import { kebabCase } from "case-anything";
import z from "zod";

const DEFAULT_APP_ID = "unknown";

// Apps browsers start on before navigating anywhere: about:blank, data:, chrome://newtab.
const PLACEHOLDER_APP_IDS = new Set<string>([
  "",
  "about-blank",
  "data",
  "newtab",
]);

export const AppId = z
  .string()
  .catch(() => DEFAULT_APP_ID)
  .transform((val) => {
    try {
      const url = URL.parse(val);
      if (url?.host) val = url.host;
    } catch {}

    const id = kebabCase(val);
    return PLACEHOLDER_APP_IDS.has(id) ? DEFAULT_APP_ID : id;
  })
  .brand("AppId");

export type AppId = z.infer<typeof AppId>;

export const UNKNOWN_APP_ID: AppId = DEFAULT_APP_ID as AppId;
