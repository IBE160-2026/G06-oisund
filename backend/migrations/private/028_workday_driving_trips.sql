CREATE TABLE workday_driving_trips (
 workday_id uuid PRIMARY KEY REFERENCES workdays(id) ON DELETE CASCADE,
 activity_id uuid NOT NULL,
 selection_revision integer NOT NULL CHECK (selection_revision > 0),
 active boolean NOT NULL
);

CREATE TABLE private_test_trips (
 owner uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 line_code text NOT NULL,
 reference jsonb NOT NULL,
 position integer NOT NULL CHECK (position > 0),
 progress_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL
);
