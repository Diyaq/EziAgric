import type { Meta, StoryObj } from "@storybook/react";
import type { TimelineEvent } from "@/types/trade";
import { TradeTimeline } from "./TradeTimeline";
import { sampleTrade } from "./trade.fixtures";

const meta: Meta<typeof TradeTimeline> = {
  title: "Trade/TradeTimeline",
  component: TradeTimeline,
  tags: ["autodocs"],
};

export default meta;

type Story = StoryObj<typeof TradeTimeline>;

const withStatus = (status: TimelineEvent["status"]) =>
  sampleTrade.timeline.map((event) => ({ ...event, status, tracking: undefined }));

export const InTransit: Story = {
  args: { events: sampleTrade.timeline },
};

export const NotStarted: Story = {
  args: {
    events: withStatus("pending").map((event) => ({ ...event, timestamp: undefined })),
  },
};

export const Settled: Story = {
  args: { events: withStatus("completed") },
};
