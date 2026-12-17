CREATE TABLE ablation_state (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    step TEXT NOT NULL,
    dirty BOOLEAN NOT NULL DEFAULT false,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO ablation_state(step) VALUES ('A0');
