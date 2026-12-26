import Module from "node:module";
import path from "node:path";
import type { StorybookConfig } from "@storybook/nextjs";

// `@storybook/nextjs` 8 resolves `next/config` while it sets up webpack, before
// `webpackFinal` runs, but Next.js 16 no longer ships that module. Point the
// lookup at a local stand-in so the build can start. The shim path has to end in
// `next/config.js` because the framework derives its webpack alias from it.
// Remove this once Storybook is upgraded to a release that supports Next.js 16.
const nextConfigShim = path.join(__dirname, "shims", "next", "config.js");
type ResolveFilename = (request: string, ...rest: unknown[]) => string;
const nodeModule = Module as unknown as { _resolveFilename: ResolveFilename };
const resolveFilename = nodeModule._resolveFilename;
nodeModule._resolveFilename = function (this: unknown, request, ...rest) {
  if (request === "next/config") return nextConfigShim;
  return resolveFilename.call(this, request, ...rest);
};

const config: StorybookConfig = {
  stories: ["../src/**/*.mdx", "../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: [
    "@storybook/addon-essentials",
    "@storybook/addon-interactions",
  ],
  framework: {
    name: "@storybook/nextjs",
    options: {},
  },
  staticDirs: ["../public"],
  docs: {
    autodocs: "tag",
  },
};

export default config;
