import React from 'react';
import { afterAll, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originals = await Promise.all([
  '@tauri-apps/api/app',
  '../../src/services/updateService',
  '../../src/contexts/ConfigContext',
  '../../src/components/UpdateDialog',
  '../../src/components/AnalyticsConsentSwitch',
  '../../src/components/ui/switch',
  '../../src/lib/analytics',
].map(async path => [path, { ...await import(path) }] as const));
afterAll(() => { for (const [path, exports] of originals) mock.module(path, () => exports); });

const checkForUpdates = mock(async () => ({ available: true, currentVersion: '0.1.0', version: '0.2.0' }));
mock.module('@tauri-apps/api/app', () => ({ getVersion: async () => '0.1.0' }));
mock.module('../../src/services/updateService', () => ({ updateService: { checkForUpdates } }));
mock.module('../../src/contexts/ConfigContext', () => ({
  useConfig: () => ({
    notificationSettings: null,
    storageLocations: null,
    isLoadingPreferences: false,
    loadPreferences: () => {},
    updateNotificationSettings: async () => {},
  }),
}));
mock.module('../../src/components/UpdateDialog', () => ({
  UpdateDialog: ({ open, updateInfo }: { open: boolean; updateInfo: { version?: string } | null }) =>
    <div data-update-dialog={open} data-update-version={updateInfo?.version} />,
}));
mock.module('../../src/components/AnalyticsConsentSwitch', () => ({ default: () => null }));
mock.module('../../src/components/ui/switch', () => ({ Switch: () => null }));
mock.module('../../src/lib/analytics', () => ({ default: { track: async () => {} } }));

const { PreferenceSettings } = await import('../../src/components/PreferenceSettings');

test('Settings displays the app version and opens the existing update flow', async () => {
  let view: ReactTestRenderer | undefined;
  try {
    await act(async () => { view = create(<PreferenceSettings />); });
    expect(view!.root.findAllByType('p').some(p => p.children.join('') === 'Meetily v0.1.0')).toBe(true);
    const button = view!.root.findAllByType('button').find(b => b.children.includes('Check for Updates'));
    expect(button).toBeDefined();
    await act(async () => { await button!.props.onClick(); });
    expect(checkForUpdates).toHaveBeenCalledWith(true);
    expect(view!.root.findByProps({ 'data-update-dialog': true }).props['data-update-version']).toBe('0.2.0');
  } finally {
    await act(async () => { view?.unmount(); });
  }
});
