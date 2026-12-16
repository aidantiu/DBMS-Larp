\set ON_ERROR_STOP on
-- Final A11 initializer, for an empty database. Do not use for A0 bootstrap.
\ir 3nf_base.sql
\ir migrations/ablation/A6.sql
\ir migrations/ablation/A7.sql
\ir migrations/ablation/A8.sql
\ir migrations/ablation/A8b.sql
\ir migrations/ablation/A11.sql
\ir state.sql
UPDATE ablation_state SET step = 'A11';
