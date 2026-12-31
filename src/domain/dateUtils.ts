export const formatLocalDate = (value: Date): string => {
  const year = value.getFullYear();
  const month = `${value.getMonth() + 1}`.padStart(2, '0');
  const day = `${value.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** Monday-anchored start of the week containing `date`, at local midnight. */
export const startOfWeek = (date: Date): Date => {
  const day = date.getDay(); // 0=Sun
  const offset = day === 0 ? 6 : day - 1;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset);
};

export const addDays = (date: Date, days: number): Date => {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
};

export const firstOfMonth = (date: Date): Date => {
  return new Date(date.getFullYear(), date.getMonth(), 1);
};

/** Formats a duration in ms as "MM:SS", rolling to "H:MM:SS" past an hour. */
export const formatElapsed = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = `${minutes}`.padStart(2, '0');
  const ss = `${seconds}`.padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
};

export const formatDuration = (startMs: number, endMs: number): string => {
  const totalMin = Math.round((endMs - startMs) / 60_000);
  if (totalMin < 1) return '< 1 min';
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
};

/** "18:12" or "6:12 pm", whichever clock the app is showing (see timeFormat.ts). */
export const formatClockTime = (ms: number): string => {
  const d = new Date(ms);
  const h = d.getHours();
  const m = `${d.getMinutes()}`.padStart(2, '0');
  // Loaded on use: timeFormat opens the database, and the rest of this file is pure date maths
  // that plenty of modules and tests import without one.
  const { getClockFormat } = require('./timeFormat') as typeof import('./timeFormat');
  if (getClockFormat() === '24h') return `${`${h}`.padStart(2, '0')}:${m}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "17 Sep" */
export const formatShortDate = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
};

/** Mon-Sun as "21 – 27 Dec 2026", naming the month or year twice only when the week crosses one. */
export const formatWeekRange = (weekStart: Date): string => {
  const end = addDays(weekStart, 6);
  const last = `${formatShortDate(end.getTime())} ${end.getFullYear()}`;
  if (weekStart.getFullYear() !== end.getFullYear()) {
    return `${formatShortDate(weekStart.getTime())} ${weekStart.getFullYear()} – ${last}`;
  }
  const sameMonth = weekStart.getMonth() === end.getMonth();
  return `${sameMonth ? weekStart.getDate() : formatShortDate(weekStart.getTime())} – ${last}`;
};
