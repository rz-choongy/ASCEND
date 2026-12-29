import { requireOptionalNativeModule } from 'expo';
import { getFirst, run } from '../db/db';

// Which clock the app shows times on. Follows the phone's own 12/24-hour setting until one is
// picked in Settings. Display only: every stored time is still a plain ms timestamp.

const CLOCK_FORMAT_KEY = 'clock_format';

export type ClockFormat = '12h' | '24h';

type LocalizationModule = { getCalendars?: () => { uses24hourClock?: boolean | null }[] };

/**
 * The phone's own setting, or null when it can't be read. Probed rather than importing
 * expo-localization: that import throws on installs built before the module was added, and
 * those installs still get this code over the air.
 */
export const getPhoneClockFormat = (): ClockFormat | null => {
  try {
    const calendar = requireOptionalNativeModule<LocalizationModule>('ExpoLocalization')?.getCalendars?.()[0];
    if (typeof calendar?.uses24hourClock !== 'boolean') return null;
    return calendar.uses24hourClock ? '24h' : '12h';
  } catch {
    return null;
  }
};

// undefined until first read. Every time on screen asks for this, so it isn't re-queried.
let picked: ClockFormat | null | undefined;

const pickedClockFormat = (): ClockFormat | null => {
  if (picked === undefined) {
    const value = getFirst<{ value: string }>('SELECT value FROM app_settings WHERE key = ? LIMIT 1;', [
      CLOCK_FORMAT_KEY,
    ])?.value;
    picked = value === '12h' || value === '24h' ? value : null;
  }
  return picked;
};

/** The pick from Settings, else the phone's setting, else 24-hour. */
export const getClockFormat = (): ClockFormat => pickedClockFormat() ?? getPhoneClockFormat() ?? '24h';

/** Picking the format the phone already uses goes back to following the phone. */
export const setClockFormat = (format: ClockFormat): void => {
  picked = format === getPhoneClockFormat() ? null : format;
  run(
    `INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
    [CLOCK_FORMAT_KEY, picked ?? '', Date.now()]
  );
};
