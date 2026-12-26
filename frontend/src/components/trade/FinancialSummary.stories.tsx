import type { Meta, StoryObj } from "@storybook/react";
import { FinancialSummary } from "./FinancialSummary";
import { sampleTrade } from "./trade.fixtures";

const meta: Meta<typeof FinancialSummary> = {
  title: "Trade/FinancialSummary",
  component: FinancialSummary,
  tags: ["autodocs"],
};

export default meta;

type Story = StoryObj<typeof FinancialSummary>;

export const Default: Story = {
  args: { trade: sampleTrade },
};

export const LargeTrade: Story = {
  args: {
    trade: {
      ...sampleTrade,
      vaultAmountLocked: 98750000,
      assetValue: 97762500,
      platformFee: 987500,
    },
  },
};

export const NoPlatformFee: Story = {
  args: {
    trade: {
      ...sampleTrade,
      assetValue: sampleTrade.vaultAmountLocked,
      platformFeePercent: 0,
      platformFee: 0,
    },
  },
};
