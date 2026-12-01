import { BookOpen, CheckCircle2, Coffee, Lock } from 'lucide-react';
import { GOAL_ICONS, goalTone } from '../../components/icons.tsx';
import { formatTime } from '../../lib/time.ts';
import type { ScheduleItem } from '../../lib/types.ts';
import { strings } from '../../strings.ts';

type Props = {
  items: ScheduleItem[];
  timeZone: string;
  now: number;
  activeItemId: string | null;
  label?: string;
};

const ICON = { size: 16, strokeWidth: 2, 'aria-hidden': true } as const;

// The icon for one block: a coffee cup for breaks, a check only when the task is really done,
// otherwise the icon of the block's goal in that goal's colour.
function BlockIcon({ item }: { item: ScheduleItem }) {
  if (item.kind === 'break') return <Coffee {...ICON} />;
  if (item.task_status === 'done') return <CheckCircle2 {...ICON} className="icon-done" />;
  const Icon = (item.goal_type && GOAL_ICONS[item.goal_type]) || BookOpen;
  const tone = item.goal_id ? `tone-${goalTone(item.goal_id)}` : '';
  return <Icon {...ICON} className={`icon-goal ${tone}`} />;
}

// A day's plan as a short list: start time, then a soft pill with an icon. Blocks that are over
// fade, the block under way (or the running one) is highlighted in mint, breaks are dashed.
export function Timeline({ items, timeZone, now, activeItemId, label = strings.today.dayTitle }: Props) {
  const sorted = [...items].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  return (
    <ol className="timeline" aria-label={label}>
      {sorted.map((item) => {
        const start = Date.parse(item.start_at);
        const end = Date.parse(item.end_at);
        const current = item.id === activeItemId || (start <= now && now < end);
        const past = !current && end <= now;
        const isBreak = item.kind === 'break';
        const title = isBreak ? strings.today.breakBlock : (item.task_title ?? '');
        const state = current ? 'is-current' : past ? 'is-past' : '';
        return (
          <li key={item.id} className={`timeline-row ${state}`}>
            <span className="timeline-time">{formatTime(item.start_at, timeZone)}</span>
            <span className={`timeline-pill${isBreak ? ' is-break' : ''}`}>
              <BlockIcon item={item} />
              <span className="timeline-title">
                <span className="visually-hidden">
                  {formatTime(item.start_at, timeZone)}–{formatTime(item.end_at, timeZone)}{' '}
                </span>
                {title}
              </span>
              {item.task_status === 'done' && (
                <span className="visually-hidden">, {strings.today.doneMarker}</span>
              )}
              {item.locked && (
                <>
                  <Lock size={14} aria-hidden="true" />
                  <span className="visually-hidden">, {strings.schedule.locked}</span>
                </>
              )}
              {current && <span className="visually-hidden">{strings.today.nowMarker}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
