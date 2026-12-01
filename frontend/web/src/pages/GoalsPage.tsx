import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { GoalIcon } from '../components/icons.tsx';
import { RetryButton, StateMessage } from '../components/ui.tsx';
import { api, errorMessage } from '../lib/api.ts';
import { strings } from '../strings.ts';
import { GoalDetail } from './goals/GoalDetail.tsx';
import { GoalForm } from './goals/GoalForm.tsx';
import type { Goal } from './goals/types.ts';

const g = strings.goals;

// Goals: the list on the left, the chosen goal (or the new-goal form) on the right.
export function GoalsPage() {
  const { goalId } = useParams();
  const navigate = useNavigate();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setGoals((await api.get<{ items: Goal[] }>('/v1/goals?limit=200')).items);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = goals?.find((goal) => goal.id === goalId) ?? null;

  return (
    <div className="page goals-page">
      <div className="page-head">
        <h1 className="page-title">{g.title}</h1>
        <button type="button" className="btn btn-secondary" onClick={() => setCreating(true)}>
          <Plus size={18} aria-hidden="true" />
          <span>{g.newGoal}</span>
        </button>
      </div>

      {error && !goals && (
        <StateMessage tone="error" action={<RetryButton onClick={() => void load()} />}>
          {error}
        </StateMessage>
      )}
      {!error && !goals && <StateMessage>{strings.status.loading}</StateMessage>}

      {goals && (
        <div className="goals-layout">
          <nav aria-label={g.listLabel} className="goals-list">
            {goals.length === 0 ? (
              <p className="muted">{g.empty}</p>
            ) : (
              <ul>
                {goals.map((goal) => (
                  <li key={goal.id}>
                    <NavLink
                      to={`/goals/${goal.id}`}
                      className="goal-link"
                      onClick={() => setCreating(false)}
                    >
                      <GoalIcon type={goal.goal_type} id={goal.id} />
                      <span className="goal-link-text">
                        <span className="goal-link-title">{goal.title}</span>
                        <span className="goal-link-meta">
                          {g.types[goal.goal_type]}
                          {goal.status !== 'active' && ` · ${g.statuses[goal.status]}`}
                        </span>
                      </span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </nav>

          <div className="goals-main">
            {creating || goals.length === 0 ? (
              <GoalForm
                onCancel={() => setCreating(false)}
                onCreated={(goal) => {
                  setCreating(false);
                  void load();
                  navigate(`/goals/${goal.id}`);
                }}
              />
            ) : selected ? (
              <GoalDetail
                key={selected.id}
                goal={selected}
                onChanged={() => void load()}
                onDeleted={() => {
                  void load();
                  navigate('/goals');
                }}
              />
            ) : (
              <p className="muted goals-hint">{g.pickOne}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
