CREATE TABLE session_driving_resume (
    session_hash text PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    workday_id uuid REFERENCES workdays(id) ON DELETE SET NULL,
    revision bigint NOT NULL CHECK (revision > 0)
);

CREATE INDEX session_driving_resume_workday ON session_driving_resume(workday_id) WHERE workday_id IS NOT NULL;
