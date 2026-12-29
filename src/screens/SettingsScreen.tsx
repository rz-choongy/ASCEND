import { useCallback, useMemo, useState } from 'react';
import { LayoutAnimation, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as Updates from 'expo-updates';
import { ensureSelectedClimbGym, getSelectedClimbGym, gymDisplayName, isUnnamedDefaultGym } from '../domain/gymStore';
import { KilterAuthError } from '../integrations/kilter/kilterAuth';
import { kilterAuth } from '../integrations/kilter/kilterClient';
import { syncKilter } from '../integrations/kilter/kilterSync';
import {
  countWideGradeBandClimbs,
  narrowWideGradeBands,
  type WideBandSummary,
} from '../domain/sessionStore';
import {
  getKilterLastSyncedAt,
  getKilterUsername,
  getShowSessionNotification,
  getSessionReminder,
  getShowLoggedVGrade,
  getShowSessionTimer,
  getShowTileVRange,
  setKilterUsername,
  setShowSessionNotification,
  setSessionReminder,
  setShowLoggedVGrade,
  setShowSessionTimer,
  setShowTileVRange,
} from '../domain/settingsStore';
import {
  requestSessionNotificationPermission,
  syncActiveSessionNotification,
} from '../domain/sessionNotification';
import { formatDaysAgo } from '../domain/strengthProgress';
import { getClockFormat, getPhoneClockFormat, setClockFormat, type ClockFormat } from '../domain/timeFormat';
import { APP_VERSION } from '../changelog';
import { newerApk, offerApk } from '../release';
import { isBugReportApiConfigured } from '../domain/bugReportApi';
import type { RootStackScreenProps } from '../navigation/types';
import {
  ACCENT_PALETTE,
  ChevronLeftIcon,
  ChevronRightIcon,
  IconButton,
  ListGroup,
  ListRow,
  MountainMarkIcon,
  PressableScale,
  SegmentedControl,
  font,
  showDialog,
  spacing,
  useTheme,
} from '../ui';
import type { AccentColorId, ThemeColors, ThemeMode } from '../ui/tokens/colors';
import type { Typography } from '../ui/tokens/typography';

const ACCENT_OPTIONS = Object.entries(ACCENT_PALETTE) as [AccentColorId, (typeof ACCENT_PALETTE)[AccentColorId]][];

type SettingsScreenProps = RootStackScreenProps<'Settings'>;


/**
 * What's actually running, not what was published — the two can disagree if the
 * device hasn't relaunched since the last `eas update`. The full id is what
 * `eas update:list` shows, so the first 8 chars are enough to cross-reference
 * without a wall of text.
 */
const runningUpdateLabel = Updates.isEmbeddedLaunch
  ? 'Embedded (dev/local build)'
  : Updates.updateId
    ? `${Updates.updateId.slice(0, 8)} · ${Updates.channel ?? 'no channel'}`
    : 'Unknown';

export const SettingsScreen = ({ navigation }: SettingsScreenProps) => {
  const { colors, typography, mode, setMode, accentId, setAccentId } = useTheme();
  const styles = useMemo(() => createStyles(colors, typography), [colors, typography]);

  const [accentOpen, setAccentOpen] = useState(false);
  const toggleAccent = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setAccentOpen((open) => !open);
  };
  const [gymName, setGymName] = useState('No gym picked');
  const [clockFormat, setClockFormatState] = useState<ClockFormat>(getClockFormat);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [loggedVGradeEnabled, setLoggedVGradeEnabled] = useState(true);
  const [tileVRangeEnabled, setTileVRangeEnabled] = useState(true);
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const apk = newerApk();
  const [kilterUser, setKilterUser] = useState<string | null>(null);
  const [kilterSyncedAt, setKilterSyncedAt] = useState<number | null>(null);
  const [isSyncingKilter, setIsSyncingKilter] = useState(false);
  const [wideBands, setWideBands] = useState<WideBandSummary>({ sessions: 0, climbs: 0 });

  useFocusEffect(
    useCallback(() => {
      const gym = getSelectedClimbGym() ?? ensureSelectedClimbGym();
      setGymName(isUnnamedDefaultGym(gym) ? 'No gym picked' : gymDisplayName(gym));
      setClockFormatState(getClockFormat());
      setTimerEnabled(getShowSessionTimer());
      setLoggedVGradeEnabled(getShowLoggedVGrade());
      setTileVRangeEnabled(getShowTileVRange());
      setNotificationEnabled(getShowSessionNotification());
      setReminderEnabled(getSessionReminder());
      setKilterSyncedAt(getKilterLastSyncedAt());
      setKilterUser(getKilterUsername());
      // Surfaced rather than left to crash silently -- an uncaught throw here would
      // leave wideBands stuck at its zero default with no visible sign anything failed.
      try {
        setWideBands(countWideGradeBandClimbs());
      } catch (e) {
        showDialog(
          'Grade-range check failed',
          e instanceof Error ? `${e.name}: ${e.message}` : String(e)
        );
      }
    }, [])
  );

  const handleToggleTimer = (value: boolean) => {
    setTimerEnabled(value);
    setShowSessionTimer(value);
  };

  const handleClockFormat = (next: ClockFormat) => {
    setClockFormat(next);
    setClockFormatState(next);
    // The live session notification quotes a start time, so it re-posts on the new clock.
    void syncActiveSessionNotification();
  };

  const handleToggleLoggedVGrade = (value: boolean) => {
    setLoggedVGradeEnabled(value);
    setShowLoggedVGrade(value);
  };

  const handleToggleTileVRange = (value: boolean) => {
    setTileVRangeEnabled(value);
    setShowTileVRange(value);
  };

  const handleToggleNotification = (value: boolean) => {
    setNotificationEnabled(value);
    setShowSessionNotification(value);
    if (value) {
      // Turning it on is the moment to ask for the OS permission; the helper prompts
      // (Android 13+) and then posts the bar if a session is already live.
      void (async () => {
        const granted = await requestSessionNotificationPermission();
        if (!granted) {
          setNotificationEnabled(false);
          setShowSessionNotification(false);
          showDialog(
            'Notifications are off',
            'Allow notifications for ASCEND in your phone settings to show a live session in the shade.'
          );
        }
      })();
    } else {
      // Clear any ongoing bar straight away rather than waiting for the next app switch.
      void syncActiveSessionNotification();
    }
  };

  const handleToggleReminder = (value: boolean) => {
    setReminderEnabled(value);
    setSessionReminder(value);
    if (value) {
      void (async () => {
        const granted = await requestSessionNotificationPermission();
        if (!granted) {
          setReminderEnabled(false);
          setSessionReminder(false);
          showDialog(
            'Notifications are off',
            'Allow notifications for ASCEND in your phone settings to get the hourly check-in.'
          );
        }
      })();
    } else {
      void syncActiveSessionNotification();
    }
  };

  // Publishing an OTA update only makes it available for download - by default the app
  // downloads it in the background on launch but keeps running the old JS until the
  // *next* cold start, so "did it update?" is otherwise a guessing game. This lets
  // people fetch + apply immediately instead of force-quitting the app twice.
  const handleCheckForUpdates = async () => {
    if (isCheckingUpdate) return;
    if (!Updates.isEnabled) {
      showDialog(
        'Updates unavailable',
        "This build doesn't support over-the-air updates (e.g. Expo Go or a local dev build)."
      );
      return;
    }
    setIsCheckingUpdate(true);
    try {
      const result = await Updates.checkForUpdateAsync();
      if (!result.isAvailable) {
        // No JS update, but a native change may need a fresh APK instead.
        if (apk) offerApk(apk);
        else showDialog('Up to date', "You're already on the latest version.");
        return;
      }
      await Updates.fetchUpdateAsync();
      showDialog('Update ready', 'Restart now to apply it?', [
        { text: 'Later', style: 'cancel' },
        { text: 'Restart', onPress: () => void Updates.reloadAsync() },
      ]);
    } catch (e) {
      showDialog("Couldn't check for updates", e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleSyncKilter = async () => {
    if (isSyncingKilter) return;
    setIsSyncingKilter(true);
    try {
      const result = await syncKilter();
      setKilterSyncedAt(getKilterLastSyncedAt());
      showDialog(
        'Kilter synced',
        result.added === 0
          ? 'No new sends to import.'
          : `Imported ${result.added} send${result.added === 1 ? '' : 's'}.`
      );
    } catch (e) {
      if (e instanceof KilterAuthError && e.kind === 'signed_out') {
        setKilterUsername(null);
        setKilterUser(null);
      }
      showDialog(
        "Couldn't sync Kilter",
        e instanceof KilterAuthError ? e.message : 'Something went wrong. Try again.'
      );
    } finally {
      setIsSyncingKilter(false);
    }
  };

  const handleDisconnectKilter = () => {
    showDialog(
      'Disconnect Kilter?',
      'ASCEND will forget your Kilter sign-in. Sends you already imported stay in your history.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            kilterAuth
              .disconnect()
              .then(() => {
                setKilterUsername(null);
                setKilterUser(null);
              })
              .catch((e: unknown) =>
                showDialog("Couldn't disconnect", e instanceof Error ? e.message : 'Something went wrong.')
              );
          },
        },
      ]
    );
  };

  const setThemeMode = (next: ThemeMode) => {
    if (next !== mode) setMode(next);
  };

  const phoneClock = getPhoneClockFormat();

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const handleRefineGrades = () => {
    // Always give the tap some feedback -- a silent no-op here is indistinguishable
    // from the button being broken, which is exactly what it looked like before this.
    if (wideBands.climbs === 0) {
      showDialog('Nothing to refine', 'Every logged climb already has an exact grade.');
      return;
    }
    showDialog(
      'Refine old grade ranges?',
      `${plural(wideBands.climbs, 'climb')} across ${plural(wideBands.sessions, 'session')} ` +
        'were logged as a range, like V3–V4. This sets each one to the middle grade so they ' +
        'pool correctly in Progress.\n\n' +
        "It's an estimate, not what you actually climbed — your original entries stay on " +
        'record as corrections rather than being overwritten.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Refine',
          onPress: () => {
            try {
              const done = narrowWideGradeBands();
              setWideBands(countWideGradeBandClimbs());
              showDialog('Grades refined', `Updated ${plural(done.climbs, 'climb')}.`);
            } catch (e) {
              showDialog(
                'Refine failed',
                e instanceof Error ? `${e.name}: ${e.message}` : String(e)
              );
            }
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={styles.header}>
        <IconButton
          variant="bare"
          size={36}
          onPress={() => navigation.goBack()}
          accessibilityLabel="Back"
          hitSlop={8}
          style={styles.backButton}
        >
          <ChevronLeftIcon size={20} color={colors.textPrimary} strokeWidth={1.8} />
        </IconButton>
        <Text style={styles.title}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.sectionLabel}>Appearance</Text>
        <ListGroup>
          <ListRow
            title="Theme"
            right={
              <View style={styles.themePicker}>
                <SegmentedControl
                  options={[
                    { value: 'light', label: 'Light' },
                    { value: 'dark', label: 'Dark' },
                  ]}
                  value={mode}
                  onChange={setThemeMode}
                />
              </View>
            }
          />
          <ListRow
            title="Clock"
            subtitle={phoneClock ? `Your phone uses ${phoneClock}` : undefined}
            right={
              <View style={styles.themePicker}>
                <SegmentedControl
                  options={[
                    { value: '12h', label: '12h' },
                    { value: '24h', label: '24h' },
                  ]}
                  value={clockFormat}
                  onChange={handleClockFormat}
                />
              </View>
            }
          />
          <View style={styles.accentBlock}>
            {/* Collapsed: one row showing the current colour. Tap to open the grid;
                picks apply live and the grid stays open until the row is tapped again. */}
            <PressableScale
              onPress={toggleAccent}
              scaleTo={0.98}
              accessibilityLabel={`Accent colour, ${ACCENT_PALETTE[accentId].label}`}
              style={styles.accentHeader}
            >
              <View style={styles.accentHeaderText}>
                <Text style={styles.accentTitle}>Accent colour</Text>
                <Text style={styles.accentSubtitle}>{ACCENT_PALETTE[accentId].label}</Text>
              </View>
              <View style={[styles.accentCurrent, { backgroundColor: ACCENT_PALETTE[accentId].hex }]} />
              <View style={{ transform: [{ rotate: accentOpen ? '90deg' : '0deg' }] }}>
                <ChevronRightIcon size={18} color={colors.textMuted} />
              </View>
            </PressableScale>
            {accentOpen ? (
            <View style={styles.accentGrid}>
              {ACCENT_OPTIONS.map(([id, option]) => {
                const selected = id === accentId;
                return (
                  // The whole cell is the tap target; the colour is drawn inside it.
                  // A bare small swatch with hitSlop missed taps on Android.
                  <PressableScale
                    key={id}
                    onPress={() => setAccentId(id)}
                    scaleTo={0.9}
                    accessibilityLabel={option.label}
                    accessibilityState={{ selected }}
                    style={styles.accentTarget}
                  >
                    <View style={[styles.accentRing, selected ? styles.accentRingSelected : null]}>
                      <View style={[styles.accentSwatch, { backgroundColor: option.hex }]} />
                    </View>
                  </PressableScale>
                );
              })}
            </View>
            ) : null}
          </View>
        </ListGroup>

        <Text style={styles.sectionLabel}>Session</Text>
        <ListGroup>
          <ListRow
            title="Default gym"
            subtitle="Used to prefill new climbing sessions"
            meta={gymName}
            onPress={() => navigation.navigate('GymSelect')}
          />
          <ListRow
            title="Routines"
            subtitle="Saved gym workouts with target sets and reps"
            onPress={() => navigation.navigate('Routines')}
          />
          <ListRow
            title="Exercise categories"
            subtitle="Group strength exercises for the picker"
            onPress={() => navigation.navigate('Categories')}
          />
          <ListRow
            title="Session timer"
            subtitle="Show elapsed time while you log a session"
            right={
              <Switch
                value={timerEnabled}
                onValueChange={handleToggleTimer}
                trackColor={{ false: colors.fill, true: colors.accent }}
                thumbColor="#ffffff"
              />
            }
          />
          <ListRow
            title="V grade on logged climbs"
            subtitle="Show the V grade beside each climb at colour or number-graded gyms"
            right={
              <Switch
                value={loggedVGradeEnabled}
                onValueChange={handleToggleLoggedVGrade}
                trackColor={{ false: colors.fill, true: colors.accent }}
                thumbColor="#ffffff"
              />
            }
          />
          <ListRow
            title="V range on grade tiles"
            subtitle="Show each tile's V range under the gym's own grade"
            right={
              <Switch
                value={tileVRangeEnabled}
                onValueChange={handleToggleTileVRange}
                trackColor={{ false: colors.fill, true: colors.accent }}
                thumbColor="#ffffff"
              />
            }
          />
          <ListRow
            title="Live session notification"
            subtitle="Show an ongoing notification while a session is open"
            right={
              <Switch
                value={notificationEnabled}
                onValueChange={handleToggleNotification}
                trackColor={{ false: colors.fill, true: colors.accent }}
                thumbColor="#ffffff"
              />
            }
          />
          <ListRow
            title="Still climbing? reminder"
            subtitle="Check in every hour you're away from the app during a session"
            right={
              <Switch
                value={reminderEnabled}
                onValueChange={handleToggleReminder}
                trackColor={{ false: colors.fill, true: colors.accent }}
                thumbColor="#ffffff"
              />
            }
          />
        </ListGroup>

        <Text style={styles.sectionLabel}>Kilter Board</Text>
        <ListGroup>
          {kilterUser ? (
            <ListRow
              title="Sync now"
              subtitle={
                isSyncingKilter
                  ? 'Syncing…'
                  : kilterSyncedAt
                    ? `Last synced ${formatDaysAgo(kilterSyncedAt)}`
                    : 'Not synced yet'
              }
              meta={kilterUser}
              onPress={handleSyncKilter}
            />
          ) : null}
          {kilterUser ? (
            <ListRow
              title="Disconnect"
              subtitle="Keeps sends you've already imported"
              onPress={handleDisconnectKilter}
            />
          ) : null}
          {kilterUser ? null : (
            <ListRow
              title="Connect Kilter Board"
              subtitle="Import your sends from the Kilter app"
              onPress={() => navigation.navigate('KilterConnect')}
            />
          )}
        </ListGroup>

        <Text style={styles.sectionLabel}>Data</Text>
        <ListGroup>
          <ListRow
            title="Refine old grade ranges"
            subtitle={
              wideBands.climbs > 0
                ? 'Set range-graded climbs to their middle grade'
                : 'Every logged climb already has an exact grade'
            }
            meta={wideBands.climbs > 0 ? `${wideBands.climbs}` : undefined}
            onPress={handleRefineGrades}
          />
        </ListGroup>

        <Text style={styles.sectionLabel}>Support</Text>
        <ListGroup>
          <ListRow
            title="Report a bug"
            subtitle={
              isBugReportApiConfigured()
                ? 'Send a description and diagnostics straight to the fix queue'
                : 'Send a description and diagnostics by email'
            }
            onPress={() => navigation.navigate('BugReport')}
          />
        </ListGroup>

        <Text style={styles.sectionLabel}>About</Text>
        <ListGroup>
          <ListRow title="Version" meta={APP_VERSION} />
          <ListRow
            title="What's new"
            subtitle="Changes in each version"
            onPress={() => navigation.navigate('Changelog')}
          />
          <ListRow
            title="Build"
            subtitle="The update this phone is running"
            meta={runningUpdateLabel}
          />
          <ListRow
            title="Check for updates"
            subtitle={isCheckingUpdate ? 'Checking…' : 'Fetch and apply the latest update now'}
            onPress={handleCheckForUpdates}
          />
          {apk ? (
            <ListRow
              title="New app version available"
              subtitle="Needs a fresh install. Tap to download"
              onPress={() => offerApk(apk)}
            />
          ) : null}
        </ListGroup>

        <View style={styles.footer}>
          <MountainMarkIcon size={18} color={colors.accentInk} strokeWidth={2} />
          <Text style={styles.footerWord}>ASCEND</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const createStyles = (colors: ThemeColors, typography: Typography) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    // A small back control above a left-aligned display title, like the tab screens.
    header: {
      alignItems: 'flex-start',
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.xxs,
      paddingBottom: spacing.xs,
    },
    backButton: {
      marginLeft: -spacing.xs,
    },
    title: {
      ...typography.display,
    },
    content: {
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.xs,
      paddingBottom: spacing.xl,
      gap: spacing.xs,
    },
    // Grouped-list header: sits above its card, indented to the card's text column.
    sectionLabel: {
      ...typography.section,
      marginTop: spacing.s,
      marginBottom: 6,
      marginLeft: spacing.sm,
    },
    themePicker: {
      width: 144,
      marginTop: spacing.xxs,
    },

    // Accent picker: a row with the current colour; tap opens a 6 x 2 grid of swatches.
    accentBlock: {
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.s,
      backgroundColor: colors.surface,
    },
    accentHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.s,
      minHeight: 44,
    },
    accentHeaderText: { flex: 1 },
    accentCurrent: {
      width: 26,
      height: 26,
      borderRadius: 13,
    },
    accentTitle: {
      ...font('medium'),
      fontSize: 14,
      color: colors.textPrimary,
    },
    accentSubtitle: {
      ...font('regular'),
      fontSize: 13,
      color: colors.textSecondary,
      marginTop: 2,
    },
    accentGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: spacing.s,
      marginTop: spacing.s,
    },
    accentTarget: {
      width: '16.66%',
      alignItems: 'center',
    },
    // Selected swatch: a textPrimary ring with a gap of surface between ring and colour.
    accentRing: {
      width: 44,
      height: 44,
      borderRadius: 22,
      borderWidth: 2,
      borderColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    accentRingSelected: {
      borderColor: colors.textPrimary,
    },
    accentSwatch: {
      width: 34,
      height: 34,
      borderRadius: 17,
    },

    footer: {
      alignItems: 'center',
      gap: 6,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
    },
    footerWord: {
      ...typography.meta,
      fontSize: 13,
      ...font('semibold'),
      color: colors.textSecondary,
    },
  });
