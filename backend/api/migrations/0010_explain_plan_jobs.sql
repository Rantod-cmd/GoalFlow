-- A6: the local model can also explain a schedule plan in plain words.
ALTER TABLE ai_job DROP CONSTRAINT ai_job_job_type_check;
ALTER TABLE ai_job ADD CONSTRAINT ai_job_job_type_check CHECK (job_type IN ('plan_goal', 'explain_plan'));
