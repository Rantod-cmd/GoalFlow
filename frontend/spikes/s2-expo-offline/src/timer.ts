import * as Notifications from 'expo-notifications';
import { db } from './db';

export type TimerKind = 'focus' | 'break';

export type RunningTimer = {
  kind: TimerKind;
  ends_at: number;
  notification_id: string | null;
};

const MESSAGES: Record<TimerKind, { title: string; body: string }> = {
  focus: { title: 'Focus block done', body: 'Time for a break. Press Start when you are ready.' },
  break: { title: 'Break is over', body: 'Press Start to begin the next focus block.' },
};

// Shows alerts even when the app is open.
export async function setupNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  await Notifications.setNotificationChannelAsync('timer', {
    name: 'Focus and break timer',
    importance: Notifications.AndroidImportance.HIGH,
  });

  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

// Starts a focus or break countdown and schedules the alert for when it ends.
export async function startTimer(kind: TimerKind, minutes: number) {
  await stopTimer();

  const seconds = Math.max(1, Math.round(minutes * 60));
  const notificationId = await Notifications.scheduleNotificationAsync({
    content: MESSAGES[kind],
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds, channelId: 'timer' },
  });

  await db.runAsync(
    'INSERT OR REPLACE INTO timer (id, kind, ends_at, notification_id) VALUES (1, ?, ?, ?)',
    kind,
    Date.now() + seconds * 1000,
    notificationId,
  );
}

export async function stopTimer() {
  const timer = await getTimer();
  if (timer && timer.notification_id) {
    await Notifications.cancelScheduledNotificationAsync(timer.notification_id);
  }
  await db.runAsync('DELETE FROM timer WHERE id = 1');
}

// Reads the running timer from SQLite so it survives an app restart.
export async function getTimer(): Promise<RunningTimer | null> {
  return db.getFirstAsync<RunningTimer>('SELECT kind, ends_at, notification_id FROM timer WHERE id = 1');
}
