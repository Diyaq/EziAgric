/**
 * Stand-in for `next/config`, which Next.js 16 removed and
 * `@storybook/nextjs` 8 still imports. See `.storybook/main.ts`.
 */
let runtimeConfig;

module.exports = {
  __esModule: true,
  default: () => runtimeConfig,
  setConfig: (config) => {
    runtimeConfig = config;
  },
};
