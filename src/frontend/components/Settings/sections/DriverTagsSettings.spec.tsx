import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriverTagSettings } from '@irdashies/types';
import { DriverTagsSettings } from './DriverTagsSettings';

const state = vi.hoisted(() => ({
  tagSettings: undefined as DriverTagSettings | undefined,
  saveTagSettings: vi.fn(),
}));

vi.mock('./useDriverTagGlobalSettings', () => ({
  useDriverTagGlobalSettings: () => ({
    tagSettings: state.tagSettings,
    loading: false,
    saveTagSettings: state.saveTagSettings,
  }),
}));

const savedTags: DriverTagSettings = {
  groups: [{ id: 'team', name: 'Team', color: 0xff0000 }],
  entries: [
    { id: '123', groupId: 'team' },
    { name: 'Morgan Lee', groupId: 'team', label: 'Captain' },
  ],
  display: { enabled: true, displayStyle: 'badge' },
};

const lastSaved = () =>
  state.saveTagSettings.mock.calls.at(-1)?.[0] as DriverTagSettings | undefined;

const idInputs = () => screen.getAllByPlaceholderText('e.g. 123456');

const lastIdInput = (): HTMLElement => {
  const inputs = idInputs();
  const input = inputs[inputs.length - 1];
  if (!input) throw new Error('Expected an entry row');
  return input;
};

describe('DriverTagsSettings', () => {
  beforeEach(() => {
    state.saveTagSettings.mockReset();
    state.tagSettings = { ...savedTags };
  });

  it('shows the tags the active profile saved', () => {
    render(<DriverTagsSettings />);

    expect(screen.getByDisplayValue('123')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Morgan Lee')).toBeInTheDocument();
  });

  it('keeps every saved tag when a new driver is added', () => {
    render(<DriverTagsSettings />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Driver' }));
    const newRow = lastIdInput();
    fireEvent.change(newRow, { target: { value: '999' } });
    fireEvent.blur(newRow);

    const saved = lastSaved();
    expect(saved?.entries).toHaveLength(3);
    expect(saved?.entries).toEqual(
      expect.arrayContaining([
        { id: '123', groupId: 'team' },
        expect.objectContaining({ name: 'Morgan Lee' }),
        expect.objectContaining({ id: '999' }),
      ])
    );
  });

  it('saves nothing for a new driver left empty', () => {
    render(<DriverTagsSettings />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Driver' }));
    fireEvent.blur(lastIdInput());

    expect(state.saveTagSettings).not.toHaveBeenCalled();
  });

  it('refuses a second driver with the same iRacing id', () => {
    render(<DriverTagsSettings />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Driver' }));
    const newRow = lastIdInput();
    fireEvent.change(newRow, { target: { value: '123' } });
    fireEvent.blur(newRow);

    expect(state.saveTagSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Driver already exists'
    );
  });

  it('removes a tag from the saved list', () => {
    render(<DriverTagsSettings />);

    const row = screen
      .getByDisplayValue('123')
      .closest('div[class*="grid"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Remove 123' }));

    expect(lastSaved()?.entries).toEqual([
      { name: 'Morgan Lee', groupId: 'team', label: 'Captain' },
    ]);
  });

  it('drops the driver of a removed group with it', () => {
    render(<DriverTagsSettings />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const saved = lastSaved();
    expect(saved?.groups).toEqual([]);
    expect(saved?.entries).toEqual([]);
  });
});
