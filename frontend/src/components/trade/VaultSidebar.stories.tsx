import type { Meta, StoryObj } from "@storybook/react";
import { VaultSidebar } from "./VaultSidebar";
import { sampleTrade } from "./trade.fixtures";

const meta: Meta<typeof VaultSidebar> = {
  title: "Trade/VaultSidebar",
  component: VaultSidebar,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
};

export default meta;

type Story = StoryObj<typeof VaultSidebar>;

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
