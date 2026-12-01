import { Target } from 'lucide-react';
import { CellProgress } from '../../components/CellProgress.tsx';
import { GoalIcon, goalTone } from '../../components/icons.tsx';
import { Card } from '../../components/ui.tsx';
import { progressText } from '../../lib/progress.ts';
import type { GoalProgress } from '../../lib/types.ts';
import { strings } from '../../strings.ts';

// One small card per active goal: its icon, how far along it is, and a progress bar.
export function GoalList({ goals }: { goals: GoalProgress[] }) {
  if (goals.length === 0) {
    return (
      <Card
        className="goal-cards"
        icon={<Target size={15} aria-hidden="true" />}
        title={strings.today.goalsTitle}
        headingId="goals-heading"
      >
        <p className="muted">{strings.today.goalsEmpty}</p>
      </Card>
    );
  }
  return (
    <section aria-labelledby="goals-heading" className="goal-cards">
      <h2 id="goals-heading" className="visually-hidden">
        {strings.today.goalsTitle}
      </h2>
      {goals.map((goal) => (
        <article key={goal.id} className="card goal-card">
          <div className="goal-card-head">
            <GoalIcon type={goal.goal_type ?? 'project'} id={goal.id} />
            <div>
              <h3 className="goal-card-title">{goal.title}</h3>
              <p className="goal-card-sub">{progressText(goal.progress)}</p>
            </div>
          </div>
          <CellProgress
            percent={goal.progress.percent}
            label={`${goal.title} progress`}
            tone={goalTone(goal.id)}
          />
        </article>
      ))}
    </section>
  );
}
