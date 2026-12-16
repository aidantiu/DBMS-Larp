\set ON_ERROR_STOP on
-- Empty database only. Load Ethan's paired seed after this script, then bloat raw.
\ir 0nf_slow.sql
\ir 3nf_base.sql
\ir state.sql
