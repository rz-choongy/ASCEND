const mockRows = new Map<string, string>();
let mockPhone: { getCalendars: () => { uses24hourClock: boolean | null }[] } | null = null;

jest.mock('../db/db', () => ({
  getFirst: (_sql: string, [key]: [string]) => {
    const value = mockRows.get(key);
    return value === undefined ? null : { value };
  },
  run: (_sql: string, [key, value]: [string, string]) => {
    mockRows.set(key, value);
  },
}));
jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockPhone }));

const phoneUses24h = (uses24hourClock: boolean | null) => ({ getCalendars: () => [{ uses24hourClock }] });

// A fresh copy each time, like a cold start: the module remembers the pick after its first read.
const launch = () => {
  jest.resetModules();
  return {
    ...(require('./timeFormat') as typeof import('./timeFormat')),
    ...(require('./dateUtils') as typeof import('./dateUtils')),
  };
};

const at = (h: number, m: number) => new Date(2026, 11, 29, h, m).getTime();

beforeEach(() => {
  mockRows.clear();
  mockPhone = null;
});

describe('clock format', () => {
  it('follows the phone until one is picked', () => {
    mockPhone = phoneUses24h(false);
    expect(launch().getClockFormat()).toBe('12h');
    mockPhone = phoneUses24h(true);
    expect(launch().getClockFormat()).toBe('24h');
  });

  it('picks up a change to the phone setting without a restart', () => {
    mockPhone = phoneUses24h(true);
    const app = launch();
    expect(app.getClockFormat()).toBe('24h');
    mockPhone = phoneUses24h(false);
    expect(app.getClockFormat()).toBe('12h');
  });

  it('falls back to 24-hour when the phone setting cannot be read', () => {
    expect(launch().getClockFormat()).toBe('24h');
    mockPhone = phoneUses24h(null);
    expect(launch().getClockFormat()).toBe('24h');
  });

  it('keeps a pick over the phone setting, across restarts', () => {
    mockPhone = phoneUses24h(true);
    launch().setClockFormat('12h');
    expect(launch().getClockFormat()).toBe('12h');
  });

  it('goes back to following the phone when the pick matches it', () => {
    mockPhone = phoneUses24h(true);
    const app = launch();
    app.setClockFormat('12h');
    app.setClockFormat('24h');
    mockPhone = phoneUses24h(false);
    expect(app.getClockFormat()).toBe('12h');
    expect(launch().getClockFormat()).toBe('12h');
  });

  it('keeps any pick when the phone setting cannot be read', () => {
    launch().setClockFormat('24h');
    mockPhone = phoneUses24h(false);
    expect(launch().getClockFormat()).toBe('24h');
  });
});

describe('formatClockTime', () => {
  it('formats 24-hour times', () => {
    const app = launch();
    app.setClockFormat('24h');
    expect([at(0, 5), at(9, 30), at(12, 0), at(18, 12)].map(app.formatClockTime)).toEqual([
      '00:05',
      '09:30',
      '12:00',
      '18:12',
    ]);
  });

  it('formats 12-hour times', () => {
    const app = launch();
    app.setClockFormat('12h');
    expect([at(0, 5), at(9, 30), at(12, 0), at(18, 12)].map(app.formatClockTime)).toEqual([
      '12:05 am',
      '9:30 am',
      '12:00 pm',
      '6:12 pm',
    ]);
  });
});
