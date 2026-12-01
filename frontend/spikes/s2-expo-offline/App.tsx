import { useCallback, useEffect, useState } from 'react';
import { Button, FlatList, Pressable, SafeAreaView, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { listOutbox, listTasks, setupDatabase, OutboxEntry, Task } from './src/db';
import { API_URL, changeTaskStatus, resolveKeepMine, resolveUseServer, syncNow } from './src/sync';
import { getTimer, setupNotifications, startTimer, stopTimer, RunningTimer, TimerKind } from './src/timer';

const FOCUS_MINUTES = 50;
const BREAK_MINUTES = 5;
const TEST_FOCUS_MINUTES = 1;
const TEST_BREAK_MINUTES = 0.5;
const AUTO_SYNC_MS = 15000;

export default function App() {
  const [ready, setReady] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [syncMessage, setSyncMessage] = useState('Not synced yet');
  const [timer, setTimer] = useState<RunningTimer | null>(null);
  const [now, setNow] = useState(Date.now());
  const [testMode, setTestMode] = useState(true);
  const [alertsAllowed, setAlertsAllowed] = useState(true);

  const reload = useCallback(async () => {
    setTasks(await listTasks());
    setOutbox(await listOutbox());
    setTimer(await getTimer());
  }, []);

  const runSync = useCallback(async () => {
    setSyncMessage('Syncing…');
    try {
      await syncNow();
      setSyncMessage(`Synced at ${new Date().toLocaleTimeString()}`);
    } catch {
      setSyncMessage('Offline – changes are kept and will sync later');
    }
    await reload();
  }, [reload]);

  useEffect(() => {
    async function start() {
      await setupDatabase();
      setAlertsAllowed(await setupNotifications());
      setReady(true);
      await reload();
      await runSync();
    }
    start();
  }, [reload, runSync]);

  useEffect(() => {
    const syncTimer = setInterval(runSync, AUTO_SYNC_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(syncTimer);
      clearInterval(clock);
    };
  }, [runSync]);

  async function toggleDone(task: Task) {
    await changeTaskStatus(task, task.status === 'done' ? 'todo' : 'done');
    await reload();
  }

  async function onStart(kind: TimerKind) {
    const focus = testMode ? TEST_FOCUS_MINUTES : FOCUS_MINUTES;
    const rest = testMode ? TEST_BREAK_MINUTES : BREAK_MINUTES;
    await startTimer(kind, kind === 'focus' ? focus : rest);
    await reload();
  }

  async function onStop() {
    await stopTimer();
    await reload();
  }

  if (!ready) {
    return (
      <SafeAreaView style={styles.center}>
        <Text>Loading…</Text>
      </SafeAreaView>
    );
  }

  const pendingCount = outbox.filter((o) => o.state === 'pending').length;
  const problems = outbox.filter((o) => o.state !== 'pending');

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="auto" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Spike S2</Text>
        <Text style={styles.small}>API: {API_URL}</Text>

        <View style={styles.card}>
          <Text style={styles.subheading}>Timer</Text>
          <TimerView timer={timer} now={now} />
          {!alertsAllowed && <Text style={styles.warning}>Notifications are blocked. Allow them in system settings.</Text>}
          <View style={styles.row}>
            <Button title="Start focus" onPress={() => onStart('focus')} />
            <Button title="Start break" onPress={() => onStart('break')} />
            <Button title="Stop" onPress={onStop} />
          </View>
          <View style={styles.row}>
            <Text>Test lengths (1 min / 30 s)</Text>
            <Switch value={testMode} onValueChange={setTestMode} />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.subheading}>Sync</Text>
          <Text>{syncMessage}</Text>
          <Text>{pendingCount} change(s) waiting to sync</Text>
          <Button title="Sync now" onPress={runSync} />
        </View>

        {problems.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.subheading}>Needs attention</Text>
            {problems.map((entry) => (
              <ProblemRow key={entry.mutation_id} entry={entry} tasks={tasks} onDone={reload} />
            ))}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.subheading}>Tasks</Text>
          {tasks.length === 0 && <Text>No tasks yet. Connect once to download them.</Text>}
          <FlatList
            scrollEnabled={false}
            data={tasks}
            keyExtractor={(t) => t.id}
            renderItem={({ item }) => (
              <Pressable style={styles.task} onPress={() => toggleDone(item)}>
                <Text style={item.status === 'done' ? styles.done : undefined}>{item.title}</Text>
                <Text style={styles.small}>{item.status}</Text>
              </Pressable>
            )}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function TimerView({ timer, now }: { timer: RunningTimer | null; now: number }) {
  if (!timer) return <Text>No timer running.</Text>;

  const left = Math.max(0, Math.round((timer.ends_at - now) / 1000));
  const label = timer.kind === 'focus' ? 'Focus' : 'Break';
  if (left === 0) return <Text>{label} finished. Press Start to continue.</Text>;

  const minutes = Math.floor(left / 60);
  const seconds = String(left % 60).padStart(2, '0');
  return (
    <Text style={styles.clock}>
      {label} {minutes}:{seconds}
    </Text>
  );
}

function ProblemRow({ entry, tasks, onDone }: { entry: OutboxEntry; tasks: Task[]; onDone: () => void }) {
  const mutation = JSON.parse(entry.payload);
  const task = tasks.find((t) => t.id === mutation.id);
  const myStatus = mutation.changes.status.to;

  async function keepMine() {
    if (task) await resolveKeepMine(entry.mutation_id, task, myStatus);
    onDone();
  }

  async function useServer() {
    await resolveUseServer(entry.mutation_id);
    onDone();
  }

  return (
    <View style={styles.problem}>
      <Text>
        {task ? task.title : mutation.id}: you set "{myStatus}". {entry.last_error}
      </Text>
      <View style={styles.row}>
        {entry.state === 'conflict' && <Button title="Keep mine" onPress={keepMine} />}
        <Button title={entry.state === 'conflict' ? 'Use server' : 'Discard'} onPress={useServer} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingTop: 48, gap: 12 },
  heading: { fontSize: 24, fontWeight: '600' },
  subheading: { fontSize: 18, fontWeight: '600', marginBottom: 6 },
  small: { color: '#666', fontSize: 12 },
  card: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  clock: { fontSize: 32, fontVariant: ['tabular-nums'] },
  warning: { color: '#b00020' },
  task: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#eee' },
  done: { textDecorationLine: 'line-through', color: '#888' },
  problem: { paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#eee' },
});
