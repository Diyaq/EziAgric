import type { Meta, StoryObj } from '@storybook/react';
import CountdownTimer from './CountdownTimer';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const meta: Meta<typeof CountdownTimer> = {
  title: 'Components/CountdownTimer',
  component: CountdownTimer,
  tags: ['autodocs'],
};

export default meta;

type Story = StoryObj<typeof CountdownTimer>;

export const Running: Story = {
  args: { deadline: Date.now() + 3 * DAY_MS },
};

export const LessThanAnHour: Story = {
  args: { deadline: Date.now() + 45 * MINUTE_MS },
};

export const Expired: Story = {
  args: { deadline: Date.now() - MINUTE_MS },
};

export const CustomClassName: Story = {
  args: { deadline: Date.now() + 3 * DAY_MS, className: 'text-2xl font-bold' },
};
