import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  buildSessionReplayMap,
  dayDotKinds,
  type SessionReplay,
} from '../domain/calendarInsights';
import { buildMonthGrid, chunkWeeks } from '../domain/calendarGrid';
import {
  addDays,
  formatClockTime,
  formatDuration,
  formatLocalDate,
  formatShortDate,
  formatWeekRange,
  startOfWeek,
} from '../domain/dateUtils';
import {
  getAbandonedSessions,
  getCompletedSessions,
  getSessionsForDateRange,
  getSessionsForMonth,
} from '../domain/sessionStore';
import type { SessionRow, SessionType } from '../domain/types';
import { useTabBarClearance } from '../navigation/tabBar';
import type { RootStackParamList, TabParamList } from '../navigation/types';
import {
  Card,
  ChevronLeftIcon,
  ChevronRightIcon,
  Chip,
  GradeChip,
  IconButton,
  SegmentedControl,
  font,
  useTheme,
} from '../ui';
import { spacing } from '../ui';
import type { ThemeColors } from '../ui/tokens/colors';
import type { Typography } from '../ui/tokens/typography';

type CalendarNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'Calendar'>,
  NativeStackNavigationProp<RootStackParamList>
>;

type CalendarView = 'month' | 'week' | 'list';

const WEEKDAY_LABELS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const WEEKDAY_FULL = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function todayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function firstOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

type SessionGroup = { dateKey: string; date: Date; sessions: SessionRow[] };

function groupSessionsByDay(sessions: SessionRow[], order: 'asc' | 'desc'): SessionGroup[] {
  const map = new Map<string, SessionRow[]>();
  sessions.forEach((session) => {
    const key = formatLocalDate(new Date(session.started_at));
    const existing = map.get(key) ?? [];
    existing.push(session);
    map.set(key, existing);
  });
  const groups = Array.from(map.entries()).map(([dateKey, sess]) => ({
    dateKey,
    date: new Date(sess[0].started_at),
    sessions: sess.slice().sort((a, b) => a.started_at - b.started_at),
  }));
  groups.sort((a, b) =>
    order === 'desc' ? b.date.getTime() - a.date.getTime() : a.date.getTime() - b.date.getTime()
  );
  return groups;
}

export function CalendarScreen() {
  const navigation = useNavigation<CalendarNavProp>();
  const { colors, typography } = useTheme();
  const styles = useMemo(() => createStyles(colors, typography), [colors, typography]);
  const tabBarClearance = useTabBarClearance();
  const panelContentStyle = [styles.sessionPanelContent, { paddingBottom: tabBarClearance }];
  // Neutral ink marks; the accent is kept for today and the selected day.
  const DOT_CLIMB = colors.textPrimary;
  const DOT_STRENGTH = colors.textSecondary;
  const today = todayDate();

  const [viewMode, setViewMode] = useState<CalendarView>('month');
  const [currentMonth, setCurrentMonth] = useState<Date>(() => firstOfMonth(today));
  const [selectedDate, setSelectedDate] = useState<Date>(today);
  const [typeFilter, setTypeFilter] = useState<SessionType | null>(null);
  // Sessions closed without finishing (abandoned) instead of the normal completed ones.
  const [showDiscarded, setShowDiscarded] = useState(false);
  // Trigger to force refresh when the screen re-focuses or the app comes back to the front
  const [refreshKey, setRefreshKey] = useState(0);
  const lastToday = useRef(today);

  const refresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
    // Left open past midnight: "today" has moved on, so take the selection with it, unless
    // another day was picked.
    const now = todayDate();
    const previous = lastToday.current;
    if (sameDay(now, previous)) return;
    lastToday.current = now;
    setSelectedDate((selected) => {
      if (!sameDay(selected, previous)) return selected;
      setCurrentMonth(firstOfMonth(now));
      return now;
    });
  }, []);

  useFocusEffect(refresh);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const hasDiscarded = useMemo(() => {
    void refreshKey;
    return getAbandonedSessions().length > 0;
  }, [refreshKey]);

  const thisMonth = firstOfMonth(today);
  const earliestMonth = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 12, 1);
  const canGoPrev = currentMonth.getTime() > earliestMonth.getTime();
  const canGoNext = currentMonth.getTime() < thisMonth.getTime();

  const monthSessions = useMemo(() => {
    // refreshKey intentionally used to bust memo on focus
    void refreshKey;
    return getSessionsForMonth(
      currentMonth.getFullYear(),
      currentMonth.getMonth(),
      showDiscarded ? 'abandoned' : 'completed'
    );
  }, [currentMonth, refreshKey, showDiscarded]);

  const sessionReplayById = useMemo(() => {
    return buildSessionReplayMap(monthSessions, { climb: DOT_CLIMB, strength: DOT_STRENGTH });
  }, [monthSessions]);

  /** Map of 'YYYY-MM-DD' -> SessionRow[] */
  const sessionsByDate = useMemo(() => {
    const map = new Map<string, SessionRow[]>();
    for (const s of monthSessions) {
      const key = formatLocalDate(new Date(s.started_at));
      const existing = map.get(key) ?? [];
      existing.push(s);
      map.set(key, existing);
    }
    return map;
  }, [monthSessions]);

  const grid = useMemo(() => buildMonthGrid(currentMonth), [currentMonth]);

  function selectMonth(monthOffset: number) {
    setCurrentMonth((month) => {
      const target = new Date(month.getFullYear(), month.getMonth() + monthOffset, 1);
      setSelectedDate((selected) => {
        const daysInTargetMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
        const selectedDay = Math.min(selected.getDate(), daysInTargetMonth);
        return new Date(target.getFullYear(), target.getMonth(), selectedDay);
      });
      return target;
    });
  }

  function prevMonth() {
    if (!canGoPrev) return;
    selectMonth(-1);
  }

  function nextMonth() {
    if (!canGoNext) return;
    selectMonth(1);
  }

  const monthCount = typeFilter ? monthSessions.filter((s) => s.type === typeFilter).length : monthSessions.length;
  const monthCountNoun =
    typeFilter === 'climb' ? 'climbing session' : typeFilter === 'strength' ? 'strength session' : 'session';

  const selectedKey = formatLocalDate(selectedDate);
  const selectedSessions = useMemo(() => {
    const all = sessionsByDate.get(selectedKey) ?? [];
    return typeFilter ? all.filter((s) => s.type === typeFilter) : all;
  }, [sessionsByDate, selectedKey, typeFilter]);

  // Week view
  const weekStart = useMemo(() => startOfWeek(selectedDate), [selectedDate]);
  const canGoPrevWeek = weekStart.getTime() > startOfWeek(earliestMonth).getTime();
  const canGoNextWeek = weekStart.getTime() < startOfWeek(today).getTime();

  const weekSessions = useMemo(() => {
    void refreshKey;
    return getSessionsForDateRange(
      weekStart.getTime(),
      addDays(weekStart, 7).getTime(),
      showDiscarded ? 'abandoned' : 'completed'
    );
  }, [weekStart, refreshKey, showDiscarded]);

  const weekSessionReplayById = useMemo(
    () => buildSessionReplayMap(weekSessions, { climb: DOT_CLIMB, strength: DOT_STRENGTH }),
    [weekSessions]
  );

  const filteredWeekSessions = useMemo(
    () => (typeFilter ? weekSessions.filter((s) => s.type === typeFilter) : weekSessions),
    [weekSessions, typeFilter]
  );

  const weekGroups = useMemo(
    () => groupSessionsByDay(filteredWeekSessions, 'desc'),
    [filteredWeekSessions]
  );

  // Month view reads the selected day's sessions from `currentMonth`, so stepping
  // weeks has to carry the month along or switching back shows the wrong month.
  function stepWeek(days: number) {
    const next = addDays(selectedDate, days);
    setSelectedDate(next);
    setCurrentMonth(firstOfMonth(next));
  }

  function prevWeek() {
    if (!canGoPrevWeek) return;
    stepWeek(-7);
  }

  function nextWeek() {
    if (!canGoNextWeek) return;
    stepWeek(7);
  }

  // List view (all-time)
  const allSessions = useMemo(() => {
    void refreshKey;
    return showDiscarded ? getAbandonedSessions() : getCompletedSessions();
  }, [refreshKey, showDiscarded]);

  const allSessionReplayById = useMemo(
    () => buildSessionReplayMap(allSessions, { climb: DOT_CLIMB, strength: DOT_STRENGTH }),
    [allSessions]
  );

  const filteredAllSessions = useMemo(
    () => (typeFilter ? allSessions.filter((s) => s.type === typeFilter) : allSessions),
    [allSessions, typeFilter]
  );

  const allGroups = useMemo(() => groupSessionsByDay(filteredAllSessions, 'desc'), [filteredAllSessions]);

  function formatSessionTitle(session: SessionRow): string {
    return session.title?.trim() || (session.type === 'climb' ? 'Climbing' : 'Strength');
  }

  function formatGroupLabel(date: Date): string {
    return `${sameDay(date, today) ? 'Today' : WEEKDAY_FULL[date.getDay()]} · ${formatShortDate(date.getTime())}`;
  }

  /** One compact session row: title and time, the hardest grade as a chip, the duration. */
  function renderSessionRow(
    session: SessionRow,
    replayById: Map<string, SessionReplay>,
    isFirst: boolean
  ) {
    const replay = replayById.get(session.id);
    const hardestGradeLabel = session.type === 'climb' ? replay?.hardestGradeLabel : undefined;

    return (
      <TouchableOpacity
        key={session.id}
        style={[styles.sessRow, !isFirst && styles.sessRowBorder]}
        onPress={() => navigation.navigate('SessionDetail', { sessionId: session.id })}
        activeOpacity={0.75}
      >
        <View style={styles.sessBody}>
          <Text style={styles.sessType} numberOfLines={1}>
            {formatSessionTitle(session)}
          </Text>
          <Text style={styles.sessMeta}>
            {formatClockTime(session.started_at)}
            {session.completed_at != null
              ? ` · ${formatDuration(session.started_at, session.completed_at)}`
              : ''}
          </Text>
        </View>
        {hardestGradeLabel && replay ? (
          <GradeChip variant="dot" label={hardestGradeLabel} color={replay.dotColor} />
        ) : null}
        <ChevronRightIcon color={colors.textMuted} size={16} />
      </TouchableOpacity>
    );
  }

  /** One card containing all of a day's sessions as compact rows. */
  function renderDayCard(sessions: SessionRow[], replayById: Map<string, SessionReplay>) {
    if (sessions.length === 0) {
      return (
        <Text style={styles.noSessions}>
          {showDiscarded ? 'No discarded sessions on this day' : 'No sessions on this day'}
        </Text>
      );
    }
    return (
      <Card style={styles.dayCard}>
        {sessions.map((session, i) => renderSessionRow(session, replayById, i === 0))}
      </Card>
    );
  }

  function renderGroupedList(groups: SessionGroup[], replayById: Map<string, SessionReplay>) {
    if (groups.length === 0) {
      return (
        <Text style={styles.noSessions}>
          {showDiscarded ? 'No discarded sessions here' : 'No sessions here yet'}
        </Text>
      );
    }
    return groups.map((group) => (
      <View key={group.dateKey} style={styles.groupBlock}>
        <Text style={styles.groupDateLabel}>{formatGroupLabel(group.date)}</Text>
        {renderDayCard(group.sessions, replayById)}
      </View>
    ));
  }

  // One compact pill on the title row: tap cycles All -> Climb -> Strength. Filters every
  // view, including the month's dots.
  const nextTypeFilter: Record<string, SessionType | null> = {
    all: 'climb',
    climb: 'strength',
    strength: null,
  };
  const typeFilterLabel =
    typeFilter === 'climb' ? 'Climb only' : typeFilter === 'strength' ? 'Strength only' : 'All types';

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.titleRow}>
        <Text style={styles.screenTitle}>Calendar</Text>
        <Chip
          label={typeFilterLabel}
          selected={typeFilter !== null}
          onPress={() => setTypeFilter((f) => nextTypeFilter[f ?? 'all'])}
          style={styles.filterPill}
        />
      </View>

      <View style={styles.viewSwitcher}>
        <SegmentedControl
          options={[
            { value: 'month', label: 'Month' },
            { value: 'week', label: 'Week' },
            { value: 'list', label: 'List' },
          ]}
          value={viewMode}
          onChange={setViewMode}
        />
        {hasDiscarded || showDiscarded ? (
          <TouchableOpacity
            onPress={() => setShowDiscarded((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ selected: showDiscarded }}
            hitSlop={10}
            activeOpacity={0.6}
          >
            <Text style={[styles.discardedLink, showDiscarded && styles.discardedLinkActive]}>
              {showDiscarded ? 'Hide discarded' : 'Discarded'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {showDiscarded ? (
        <Text style={styles.discardedBanner}>
          Showing sessions you closed without finishing — tap one to restore or delete it for good.
        </Text>
      ) : null}

      {viewMode === 'month' ? (
        <>
          <View style={styles.header}>
            <IconButton
              variant="bare"
              onPress={prevMonth}
              disabled={!canGoPrev}
              accessibilityLabel="Previous month"
              hitSlop={12}
            >
              <ChevronLeftIcon color={canGoPrev ? colors.textSecondary : colors.textMuted} />
            </IconButton>

            <Text style={styles.monthLabel}>
              {MONTH_NAMES[currentMonth.getMonth()]} {currentMonth.getFullYear()}
            </Text>

            <IconButton
              variant="bare"
              onPress={nextMonth}
              disabled={!canGoNext}
              accessibilityLabel="Next month"
              hitSlop={12}
            >
              <ChevronRightIcon color={canGoNext ? colors.textSecondary : colors.textMuted} />
            </IconButton>
          </View>

          <View style={styles.weekdayRow}>
            {WEEKDAY_LABELS.map((label) => (
              <View key={label} style={styles.weekdayCell}>
                <Text style={styles.weekdayText}>{label}</Text>
              </View>
            ))}
          </View>

          <View style={styles.grid}>
            {chunkWeeks(grid).map((week, weekIdx) => (
              <View key={`week-${weekIdx}`} style={styles.weekRow}>
                {week.map((day, dayIdx) => {
                  const idx = weekIdx * 7 + dayIdx;
                  if (!day) {
                    return <View key={`blank-${idx}`} style={styles.dayCell} />;
                  }

                  const key = formatLocalDate(day);
                  const daySessions = (sessionsByDate.get(key) ?? []).filter(
                    (s) => !typeFilter || s.type === typeFilter
                  );
                  const dots = dayDotKinds(daySessions);
                  const isToday = sameDay(day, today);
                  const isSelected = sameDay(day, selectedDate);

                  return (
                    <TouchableOpacity
                      key={key}
                      style={styles.dayCell}
                      onPress={() => setSelectedDate(day)}
                      activeOpacity={0.7}
                    >
                      <View
                        style={[
                          styles.dayNumberWrapper,
                          isSelected && styles.dayNumberSelected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayNumber,
                            isToday && !isSelected && styles.dayNumberTodayText,
                            isSelected && styles.dayNumberSelectedText,
                          ]}
                        >
                          {day.getDate()}
                        </Text>
                      </View>
                      {/* One small dot per type: accent for climbing, grey for strength.
                          A day with both shows the two side by side. */}
                      <View style={styles.dayDots}>
                        {dots.map((kind) => (
                          <View
                            key={kind}
                            style={[styles.dayDot, kind === 'climb' ? styles.dayDotClimb : styles.dayDotStrength]}
                          />
                        ))}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>

          <View style={styles.divider} />

          <ScrollView style={styles.sessionPanel} contentContainerStyle={panelContentStyle}>
            <Text style={styles.panelDateLabel}>{formatGroupLabel(selectedDate)}</Text>

            {renderDayCard(selectedSessions, sessionReplayById)}

            <Text style={styles.monthCountFooter}>
              {monthCount} {monthCountNoun}
              {monthCount === 1 ? '' : 's'}{' '}
              {showDiscarded ? 'discarded this month' : 'logged this month'}
            </Text>
          </ScrollView>
        </>
      ) : null}

      {viewMode === 'week' ? (
        <>
          <View style={styles.header}>
            <IconButton
              variant="bare"
              onPress={prevWeek}
              disabled={!canGoPrevWeek}
              accessibilityLabel="Previous week"
              hitSlop={12}
            >
              <ChevronLeftIcon color={canGoPrevWeek ? colors.textSecondary : colors.textMuted} />
            </IconButton>

            <Text style={styles.monthLabel}>{formatWeekRange(weekStart)}</Text>

            <IconButton
              variant="bare"
              onPress={nextWeek}
              disabled={!canGoNextWeek}
              accessibilityLabel="Next week"
              hitSlop={12}
            >
              <ChevronRightIcon color={canGoNextWeek ? colors.textSecondary : colors.textMuted} />
            </IconButton>
          </View>

          <ScrollView style={styles.sessionPanel} contentContainerStyle={panelContentStyle}>
            {renderGroupedList(weekGroups, weekSessionReplayById)}
          </ScrollView>
        </>
      ) : null}

      {viewMode === 'list' ? (
        <ScrollView style={styles.sessionPanel} contentContainerStyle={panelContentStyle}>
          {renderGroupedList(allGroups, allSessionReplayById)}
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}

const DAY_CELL_SIZE = 28;

const createStyles = (colors: ThemeColors, typography: Typography) =>
  StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingTop: spacing.sm,
  },

  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.xs,
  },
  screenTitle: {
    ...typography.display,
  },
  discardedBanner: {
    ...typography.meta,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.xs,
  },

  viewSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.s,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.xs,
  },
  // A quiet text link: discarded sessions are a side door, not a peer of the views.
  discardedLink: {
    ...typography.meta,
    ...font('semibold'),
    textDecorationLine: 'underline',
  },
  discardedLinkActive: {
    color: colors.textPrimary,
  },
  filterPill: {
    minHeight: 32,
    paddingHorizontal: 12,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    marginBottom: 4,
  },
  monthLabel: {
    ...typography.title,
    fontSize: 15,
  },

  // Weekday labels
  weekdayRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.xs,
    marginBottom: 4,
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
  },
  weekdayText: {
    ...typography.meta,
    ...font('semibold'),
    color: colors.textMuted,
  },

  // Grid
  grid: {
    paddingHorizontal: spacing.xs,
  },
  // One row per week. Percentage widths (100/7%) in a wrapping row round up on some Android
  // densities, so the 7th cell wrapped and every week showed 6 days, shifting all the dates.
  weekRow: {
    flexDirection: 'row',
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  // Circular selection marker, the way the iOS calendar rings the chosen day.
  dayNumberWrapper: {
    width: DAY_CELL_SIZE,
    height: DAY_CELL_SIZE,
    borderRadius: DAY_CELL_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumberSelected: {
    backgroundColor: colors.accent,
  },
  dayNumber: {
    fontSize: 15,
    ...font('regular'),
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dayNumberTodayText: {
    color: colors.accentInk,
    ...font('semibold'),
  },
  dayNumberSelectedText: {
    color: colors.onAction,
    ...font('semibold'),
  },
  // Fixed height so a day with no dots lines up with one that has them.
  dayDots: {
    height: 12,
    marginTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  dayDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dayDotClimb: {
    backgroundColor: colors.accent,
  },
  dayDotStrength: {
    backgroundColor: colors.textSecondary,
  },

  // Divider
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginTop: 4,
    marginHorizontal: spacing.sm,
  },

  // Session panel
  sessionPanel: {
    flex: 1,
  },
  sessionPanelContent: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  panelDateLabel: {
    ...typography.title,
    fontSize: 15,
    marginBottom: spacing.xs,
  },
  noSessions: {
    ...typography.bodyMuted,
    color: colors.textMuted,
    paddingVertical: spacing.xs,
  },
  monthCountFooter: {
    ...typography.meta,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },

  groupBlock: {
    marginBottom: spacing.md,
  },
  groupDateLabel: {
    ...typography.section,
    color: colors.textSecondary,
    marginBottom: 6,
    marginLeft: 2,
  },

  // One card per day, rows split by hairlines.
  dayCard: {
    paddingHorizontal: 12,
  },
  sessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  sessRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  sessBody: {
    flex: 1,
    minWidth: 0,
  },
  sessType: {
    ...typography.body,
    ...font('semibold'),
  },
  sessMeta: {
    ...typography.meta,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
});
