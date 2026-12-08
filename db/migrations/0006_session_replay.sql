-- The inputs of a session that ran by a case's rules: what a learner did at
-- a station and what the instructor did on the controller, each with the
-- step it took effect on, and the case and version they were given to.
-- With them the session can be run again exactly (ArchivedSession.replay,
-- src/lib/rules/replayArchive.ts). Null for a faculty-run session.
--
-- Optional: an app build that keeps the inputs works against a database
-- that has not run this. It saves the session without them and reads it
-- back without them; nothing else changes.
--
-- The column is under the table's existing row-level security: a session's
-- inputs are read and written by whoever may read and write the session.
-- The size limit bounds what one session can store.
alter table public.sessions add column if not exists replay jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sessions_replay_size' and conrelid = 'public.sessions'::regclass
  ) then
    alter table public.sessions
      add constraint sessions_replay_size check (replay is null or pg_column_size(replay) <= 4194304);
  end if;
end $$;
