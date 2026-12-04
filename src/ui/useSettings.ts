import { useSyncExternalStore } from 'react';
import { settings, type Settings } from '../lib/settings';

export function useSettings(): Settings {
  return useSyncExternalStore(
    (cb) => settings.subscribe(() => cb()),
    () => settings.get(),
  );
}
