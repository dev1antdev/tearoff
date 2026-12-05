import type { Meta, StoryObj } from '@storybook/react-vite';
import type { AppUpdatesBridge } from '@irdashies/types';
import { AppUpdateNotice } from './AppUpdateNotice';

const meta = {
  component: AppUpdateNotice,
  decorators: [
    (Story) => (
      <div className="settings-shell bg-slate-950 text-slate-200">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AppUpdateNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

const waiting = (version: string): AppUpdatesBridge => {
  window.appUpdatesBridge = {
    status: async () => ({ ready: true, version, dismissed: false }),
    restart: async () => undefined,
    dismiss: async () => undefined,
  };
  return window.appUpdatesBridge;
};

export const WaitingForRestart: Story = {
  decorators: [
    (Story) => {
      waiting('2.6.0');
      return <Story />;
    },
  ],
};

export const NoUpdate: Story = {
  decorators: [
    (Story) => {
      window.appUpdatesBridge = {
        status: async () => ({ ready: false, dismissed: false }),
        restart: async () => undefined,
        dismiss: async () => undefined,
      };
      return <Story />;
    },
  ],
};
