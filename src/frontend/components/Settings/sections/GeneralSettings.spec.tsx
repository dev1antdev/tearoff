import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';
import { GeneralSettings } from './GeneralSettings';

const mocks = vi.hoisted(() => ({
  dashboard: {
    widgets: [],
    generalSettings: { fontSize: 'md' },
  } as DashboardLayout,
  update: vi.fn(),
}));

vi.mock('@irdashies/context', () => ({
  useAvailableSimulators: () => [],
  useDashboard: () => ({
    currentDashboard: mocks.dashboard,
    onDashboardUpdated: mocks.update,
    bridge: {},
  }),
}));
vi.mock('../components/BaseSettingsSection', () => ({
  BaseSettingsSection: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

describe('individual window setting', () => {
  it('places appearance field headings below their section heading', () => {
    render(<GeneralSettings />);
    expect(
      screen.getByRole('heading', { name: 'Overlay appearance', level: 3 })
    ).toBeInTheDocument();
    for (const name of [
      'Font',
      'Font Weight',
      'Font Size',
      'Compact Mode',
      'Color Theme',
      'Highlight Color',
    ]) {
      expect(
        screen.getByRole('heading', { name, level: 4 })
      ).toBeInTheDocument();
    }
  });
  beforeEach(() => {
    mocks.update.mockClear();
    mocks.dashboard = { widgets: [], generalSettings: { fontSize: 'md' } };
  });

  it('keeps older profiles opted out and saves both choices without changing the layout', () => {
    render(<GeneralSettings />);
    const toggle = screen.getByRole('switch', {
      name: 'Individual Overlay Windows',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        widgets: mocks.dashboard.widgets,
        generalSettings: expect.objectContaining({
          fontSize: 'md',
          overlayWindowMode: 'widget',
        }),
      })
    );
    fireEvent.click(toggle);
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        generalSettings: expect.objectContaining({
          overlayWindowMode: 'display',
        }),
      })
    );
  });

  it('reads the active profile opt-in', () => {
    mocks.dashboard.generalSettings = { overlayWindowMode: 'widget' };
    render(<GeneralSettings />);
    expect(
      screen.getByRole('switch', {
        name: 'Individual Overlay Windows',
      })
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps widgets up while watching unless switched off, and saves the choice', () => {
    // A profile saved before the setting existed has no value for it.
    render(<GeneralSettings />);
    const toggle = screen.getByRole('switch', {
      name: 'Keep Widgets On Screen While Watching',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(mocks.update).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        widgets: mocks.dashboard.widgets,
        generalSettings: expect.objectContaining({
          fontSize: 'md',
          showWhileWatching: false,
        }),
      })
    );

    fireEvent.click(toggle);
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        generalSettings: expect.objectContaining({ showWhileWatching: true }),
      })
    );
  });

  it('reads the choice to hide widgets while watching', () => {
    mocks.dashboard.generalSettings = { showWhileWatching: false };
    render(<GeneralSettings />);
    expect(
      screen.getByRole('switch', {
        name: 'Keep Widgets On Screen While Watching',
      })
    ).toHaveAttribute('aria-checked', 'false');
  });

  it('switches the overlay animations off and saves the choice', () => {
    render(<GeneralSettings />);
    const toggle = screen.getByRole('switch', { name: 'Animations' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(toggle);
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        generalSettings: expect.objectContaining({ overlayAnimations: false }),
      })
    );
  });

  it('saves only the animation choice into the profile that is open', () => {
    const view = render(<GeneralSettings />);
    // The header picker switches profiles with this page still mounted.
    const opened = {
      widgets: [{ id: 'standings', enabled: true }],
      generalSettings: { fontSize: 'lg', simulator: 'lmu', fontWeight: 'bold' },
    } as unknown as DashboardLayout;
    mocks.dashboard = opened;
    view.rerender(<GeneralSettings />);

    fireEvent.click(screen.getByRole('switch', { name: 'Animations' }));

    expect(mocks.update).toHaveBeenLastCalledWith({
      ...opened,
      generalSettings: { ...opened.generalSettings, overlayAnimations: false },
    });
  });

  it('shows the selected overlay font configuration without saving on mount', () => {
    render(<GeneralSettings />);
    const sample = screen.getByRole('figure', { name: 'Overlay font sample' });
    expect(sample).toHaveTextContent('Figtree / Medium / Medium');
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Overlay font' }), {
      target: { value: 'inter' },
    });
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Overlay font weight' }),
      {
        target: { value: 'bold' },
      }
    );
    fireEvent.change(
      screen.getByRole('slider', { name: 'Overlay font size' }),
      {
        target: { value: '6' },
      }
    );
    expect(sample).toHaveTextContent('Inter / Bold / Large');
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        generalSettings: expect.objectContaining({
          fontType: 'inter',
          fontWeight: 'bold',
          fontSize: 'lg',
        }),
      })
    );
  });
});
