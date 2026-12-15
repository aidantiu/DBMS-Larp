import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_KEY, PreferencesProvider } from '../lib/preferences';
import { SettingsButton, SettingsDialog } from './SettingsDialog';

function settings(withComposer = false) {
  return render(<PreferencesProvider><MemoryRouter>{withComposer && <textarea aria-label="Composer" />}<SettingsButton /><SettingsDialog
    user={{ id: '1789000000000000011', name: 'Faker' }} isMock mode="2" configuredModes={['1', '2', 'A3']}
    sessionState="online" onModeChange={vi.fn()} onChangeUser={vi.fn()} onRefreshSession={vi.fn()}
  /></MemoryRouter></PreferencesProvider>);
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('personal settings', () => {
  it('returns focus and the caret to the composer after closing the hidden controls', async () => {
    settings(true);
    const user = userEvent.setup();
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    await user.type(composer, 'draft');
    await user.keyboard('{Control>}{Shift>}D{/Shift}{/Control}');
    expect(screen.getByRole('dialog', { name: 'User settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(composer).toHaveFocus());
    await user.keyboard(' continued');
    expect(composer).toHaveValue('draft continued');
  });

  it('saves the selected theme and restores it after remounting', async () => {
    const user = userEvent.setup();
    const first = settings();
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('radio', { name: /^Night/ }));
    expect(screen.getByRole('radio', { name: /^Night/ })).toBeChecked();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!)).toMatchObject({ theme: 'night' });
    first.unmount();
    settings();
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    expect(screen.getByRole('radio', { name: /^Night/ })).toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-theme', 'night');
  });

  it('persists the motion toggle and deletes only this app’s preferences on reset', async () => {
    localStorage.setItem('unrelated-app', 'keep');
    const user = userEvent.setup();
    settings();
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    const original = screen.getByRole('radio', { checked: true }).getAttribute('value');
    await user.click(screen.getByRole('radio', { name: /^Onyx/ }));
    await user.click(screen.getByRole('button', { name: 'Accessibility' }));
    await user.click(screen.getByRole('switch', { name: 'Enable animations' }));
    expect(screen.getByRole('switch', { name: 'Enable animations' })).not.toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-motion', 'off');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!)).toMatchObject({ motionEnabled: false });
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('button', { name: 'Reset preferences' }));
    expect(localStorage.getItem(PREFERENCES_KEY)).toBeNull();
    expect(localStorage.getItem('unrelated-app')).toBe('keep');
    expect(screen.getByRole('radio', { checked: true })).toHaveAttribute('value', original);
  });

  it('recovers from corrupt saved JSON without losing access to appearance controls', async () => {
    localStorage.setItem(PREFERENCES_KEY, '{not-json');
    settings();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved preferences were invalid');
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('radio', { name: /^Light/ }));
    expect(screen.getByRole('radio', { name: /^Light/ })).toBeChecked();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!)).toMatchObject({ theme: 'light' });
  });

  it('keeps settings usable and explains when browser storage is blocked', async () => {
    const denied = () => { throw new DOMException('Storage denied', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    settings();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('radio', { name: /^Light/ }));
    expect(screen.getByRole('radio', { name: /^Light/ })).toBeChecked();
    expect(screen.getByText(/Changes last for this visit/)).toHaveAttribute('role', 'status');
  });

  it('opens operator controls with the documented hotkey without exposing a VPC claim', async () => {
    settings();
    const user = userEvent.setup();
    await user.keyboard('{Control>}{Shift>}D{/Shift}{/Control}');
    expect(screen.getByRole('dialog', { name: 'User settings' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Request mode' })).toHaveValue('2');
    await user.click(screen.getByRole('button', { name: 'Connection' }));
    expect(screen.getByRole('status')).toHaveTextContent('Local demo');
    expect(screen.getByText('Local fixtures. Not connected to a VPC.')).toBeInTheDocument();
  });
});
