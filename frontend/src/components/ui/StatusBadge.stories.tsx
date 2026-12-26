import type { Meta, StoryObj } from "@storybook/react";
import { TRADE_STATUSES } from "@/types/trade";
import { StatusBadge } from "./StatusBadge";

const meta: Meta<typeof StatusBadge> = {
  title: "UI/StatusBadge",
  component: StatusBadge,
  tags: ["autodocs"],
  argTypes: {
    status: { control: "select", options: TRADE_STATUSES },
  },
};

export default meta;

type Story = StoryObj<typeof StatusBadge>;

export const Settled: Story = {
  args: { status: "SETTLED" },
};

export const InTransit: Story = {
  args: { status: "IN TRANSIT" },
};

export const Disputed: Story = {
  args: { status: "DISPUTED" },
};

export const Draft: Story = {
  args: { status: "DRAFT" },
};

export const Pending: Story = {
  args: { status: "PENDING" },
};

export const Small: Story = {
  args: { status: "SETTLED", size: "sm" },
};

export const WithoutIcon: Story = {
  args: { status: "SETTLED", showIcon: false },
};

export const AllVariants: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      {(["md", "sm"] as const).map((size) => (
        <div key={size} className="flex flex-wrap gap-2">
          {TRADE_STATUSES.map((status) => (
            <StatusBadge key={status} status={status} size={size} />
          ))}
          {TRADE_STATUSES.map((status) => (
            <StatusBadge key={`${status}-dot`} status={status} size={size} showIcon={false} />
          ))}
        </div>
      ))}
    </div>
  ),
};
