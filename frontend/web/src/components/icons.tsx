import { BookOpen, Briefcase, GraduationCap, Mountain, Repeat, type LucideIcon } from 'lucide-react';

// One line icon per goal type, used on goal cards and lists.
export const GOAL_ICONS: Record<string, LucideIcon> = {
  project: Briefcase,
  habit: Repeat,
  learning: GraduationCap,
  long_term: Mountain,
};

// Each goal gets one of three soft colours, picked from its id so it stays the same everywhere.
const TONES = ['coral', 'teal', 'indigo'] as const;
export function goalTone(id: string): (typeof TONES)[number] {
  let sum = 0;
  for (const ch of id) sum = (sum + ch.charCodeAt(0)) % 997;
  return TONES[sum % TONES.length] ?? 'teal';
}

export function GoalIcon({ type, id, size = 'md' }: { type: string; id: string; size?: 'sm' | 'md' }) {
  const Icon = GOAL_ICONS[type] ?? BookOpen;
  return (
    <span className={`goal-icon tone-${goalTone(id)} goal-icon-${size}`} aria-hidden="true">
      <Icon size={size === 'sm' ? 15 : 20} strokeWidth={2} />
    </span>
  );
}
