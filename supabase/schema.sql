-- Jumbo Westlede Kerstquiz 2026 — Supabase schema
-- Run this entire file once in Supabase Dashboard > SQL Editor > New query.

create table if not exists public.quiz_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  status text not null default 'lobby' check (status in ('lobby','running','finished')),
  question_index integer not null default -1,
  question_count integer not null,
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_room_secrets (
  room_id uuid primary key references public.quiz_rooms(id) on delete cascade,
  host_token text not null
);

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  position integer not null,
  prompt text not null,
  options jsonb not null,
  time_limit integer not null default 20,
  correct_answer integer not null,
  unique (room_id, position),
  check (jsonb_typeof(options) = 'array'),
  check (correct_answer >= 1 and correct_answer <= jsonb_array_length(options))
);

create table if not exists public.quiz_teams (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  name text not null,
  score integer not null default 0,
  last_answered_question integer not null default -1,
  created_at timestamptz not null default now()
);

create unique index if not exists quiz_teams_room_name_unique
  on public.quiz_teams (room_id, lower(name));

create table if not exists public.quiz_team_secrets (
  team_id uuid primary key references public.quiz_teams(id) on delete cascade,
  team_token text not null
);

create table if not exists public.quiz_submissions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.quiz_rooms(id) on delete cascade,
  team_id uuid not null references public.quiz_teams(id) on delete cascade,
  question_index integer not null,
  answer_index integer not null,
  is_correct boolean not null,
  points integer not null default 0,
  answered_at timestamptz not null default now(),
  unique (team_id, question_index)
);

-- Only room status and team names/scores are directly readable by participants.
alter table public.quiz_rooms enable row level security;
alter table public.quiz_room_secrets enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_teams enable row level security;
alter table public.quiz_team_secrets enable row level security;
alter table public.quiz_submissions enable row level security;

drop policy if exists "Public can read quiz rooms" on public.quiz_rooms;
create policy "Public can read quiz rooms" on public.quiz_rooms
  for select to anon, authenticated using (true);

drop policy if exists "Public can read quiz teams" on public.quiz_teams;
create policy "Public can read quiz teams" on public.quiz_teams
  for select to anon, authenticated using (true);

revoke all on public.quiz_room_secrets from anon, authenticated;
revoke all on public.quiz_team_secrets from anon, authenticated;
revoke all on public.quiz_questions from anon, authenticated;
revoke all on public.quiz_submissions from anon, authenticated;
revoke insert, update, delete on public.quiz_rooms from anon, authenticated;
revoke insert, update, delete on public.quiz_teams from anon, authenticated;
grant select on public.quiz_rooms, public.quiz_teams to anon, authenticated;

-- Create a room. Correct answers are stored in the private quiz_questions table.
create or replace function public.create_quiz_room(p_title text, p_questions jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room_id uuid;
  v_code text;
  v_host_token text;
  v_count integer;
begin
  if jsonb_typeof(p_questions) <> 'array' then
    raise exception 'Vragen moeten als lijst worden aangeleverd.';
  end if;
  v_count := jsonb_array_length(p_questions);
  if v_count < 1 or v_count > 100 then
    raise exception 'Een quiz moet tussen 1 en 100 vragen bevatten.';
  end if;

  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.quiz_rooms where code = v_code);
  end loop;

  v_room_id := gen_random_uuid();
  v_host_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.quiz_rooms (id, code, title, question_count)
  values (v_room_id, v_code, coalesce(nullif(trim(p_title), ''), 'Jumbo Westlede Kerstquiz 2026'), v_count);

  insert into public.quiz_room_secrets (room_id, host_token)
  values (v_room_id, v_host_token);

  insert into public.quiz_questions (room_id, position, prompt, options, time_limit, correct_answer)
  select
    v_room_id,
    (q.ordinality - 1)::integer,
    q.item->>'question',
    q.item->'answers',
    greatest(5, least(180, coalesce((q.item->>'timeLimit')::integer, 20))),
    (q.item->>'correctAnswer')::integer
  from jsonb_array_elements(p_questions) with ordinality as q(item, ordinality)
  where jsonb_typeof(q.item->'answers') = 'array'
    and jsonb_array_length(q.item->'answers') between 2 and 6
    and (q.item->>'correctAnswer')::integer between 1 and jsonb_array_length(q.item->'answers')
    and nullif(trim(q.item->>'question'), '') is not null;

  if (select count(*) from public.quiz_questions where room_id = v_room_id) <> v_count then
    delete from public.quiz_rooms where id = v_room_id;
    raise exception 'Een of meer vragen hebben geen geldige vraagtekst, antwoorden of juist antwoord.';
  end if;

  return jsonb_build_object(
    'room_id', v_room_id,
    'code', v_code,
    'host_token', v_host_token,
    'question_count', v_count,
    'question_index', -1,
    'status', 'lobby'
  );
end;
$$;

-- Public joining is only allowed while the quiz is in its lobby.
create or replace function public.join_quiz_room(p_code text, p_team_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
  v_team public.quiz_teams%rowtype;
  v_team_token text;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code));
  if not found then raise exception 'Deze quizcode bestaat niet.'; end if;
  if v_room.status <> 'lobby' then raise exception 'Deze quiz is al gestart en laat geen nieuwe teams meer toe.'; end if;
  if length(trim(coalesce(p_team_name, ''))) < 1 or length(trim(p_team_name)) > 36 then
    raise exception 'Kies een teamnaam van 1 tot 36 tekens.';
  end if;

  insert into public.quiz_teams (room_id, name)
  values (v_room.id, trim(p_team_name))
  returning * into v_team;

  v_team_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.quiz_team_secrets (team_id, team_token) values (v_team.id, v_team_token);

  return jsonb_build_object('team_id', v_team.id, 'team_name', v_team.name, 'team_token', v_team_token, 'room_id', v_room.id);
exception
  when unique_violation then
    raise exception 'Deze teamnaam is al in gebruik. Kies een andere naam.';
end;
$$;

-- Public, sanitized state: never returns correct answers or the host token.
create or replace function public.get_quiz_state(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code));
  if not found then return null; end if;

  return jsonb_build_object(
    'room_id', v_room.id,
    'code', v_room.code,
    'title', v_room.title,
    'status', v_room.status,
    'question_index', v_room.question_index,
    'question_count', v_room.question_count,
    'question', (
      select jsonb_build_object(
        'position', q.position,
        'prompt', q.prompt,
        'options', q.options,
        'time_limit', q.time_limit
      )
      from public.quiz_questions q
      where q.room_id = v_room.id and q.position = v_room.question_index
    ),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'score', t.score,
        'last_answered_question', t.last_answered_question
      ) order by t.created_at, t.name)
      from public.quiz_teams t where t.room_id = v_room.id
    ), '[]'::jsonb)
  );
end;
$$;

-- Host-only state includes answer keys and answer count. Requires the host token.
create or replace function public.get_host_state(p_code text, p_host_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
  v_state jsonb;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code));
  if not found or not exists (
    select 1 from public.quiz_room_secrets s
    where s.room_id = v_room.id and s.host_token = p_host_token
  ) then
    raise exception 'Geen geldige quizmastertoegang.';
  end if;

  v_state := public.get_quiz_state(p_code);
  return jsonb_build_object(
    'state', v_state,
    'answered_count', (
      select count(*) from public.quiz_submissions
      where room_id = v_room.id and question_index = v_room.question_index
    ),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'position', q.position,
        'prompt', q.prompt,
        'options', q.options,
        'time_limit', q.time_limit,
        'correct_answer', q.correct_answer
      ) order by q.position)
      from public.quiz_questions q where q.room_id = v_room.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.advance_quiz(p_code text, p_host_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
  v_next integer;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code)) for update;
  if not found or not exists (
    select 1 from public.quiz_room_secrets s
    where s.room_id = v_room.id and s.host_token = p_host_token
  ) then raise exception 'Geen geldige quizmastertoegang.'; end if;

  if v_room.status = 'finished' then
    return public.get_quiz_state(p_code);
  end if;

  v_next := v_room.question_index + 1;
  if v_next >= v_room.question_count then
    update public.quiz_rooms set status = 'finished', question_index = question_count
      where id = v_room.id;
  else
    update public.quiz_rooms
      set status = 'running', question_index = v_next
      where id = v_room.id;
  end if;
  return public.get_quiz_state(p_code);
end;
$$;

create or replace function public.submit_quiz_answer(p_code text, p_team_id uuid, p_team_token text, p_answer_index integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
  v_q public.quiz_questions%rowtype;
  v_correct boolean;
  v_points integer;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code));
  if not found or v_room.status <> 'running' then raise exception 'Er is momenteel geen actieve vraag.'; end if;

  if not exists (select 1 from public.quiz_teams t
    join public.quiz_team_secrets s on s.team_id = t.id
    where t.id = p_team_id and t.room_id = v_room.id and s.team_token = p_team_token) then
    raise exception 'Geen geldige teamtoegang.';
  end if;

  select * into v_q from public.quiz_questions
  where room_id = v_room.id and position = v_room.question_index;
  if not found then raise exception 'De actieve vraag kon niet worden gevonden.'; end if;

  if p_answer_index < 1 or p_answer_index > jsonb_array_length(v_q.options) then
    raise exception 'Ongeldige antwoordkeuze.';
  end if;

  v_correct := p_answer_index = v_q.correct_answer;
  v_points := case when v_correct then 1 else 0 end;

  insert into public.quiz_submissions (room_id, team_id, question_index, answer_index, is_correct, points)
  values (v_room.id, p_team_id, v_room.question_index, p_answer_index, v_correct, v_points);

  update public.quiz_teams
  set score = score + v_points, last_answered_question = v_room.question_index
  where id = p_team_id;

  return jsonb_build_object('accepted', true);
exception
  when unique_violation then
    raise exception 'Je team heeft deze vraag al beantwoord.';
end;
$$;

create or replace function public.update_quiz_question(
  p_code text, p_host_token text, p_position integer,
  p_prompt text, p_options jsonb, p_correct_answer integer, p_time_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code));
  if not found or not exists (
    select 1 from public.quiz_room_secrets s
    where s.room_id = v_room.id and s.host_token = p_host_token
  ) then raise exception 'Geen geldige quizmastertoegang.'; end if;

  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 2 and 6
     or p_correct_answer < 1 or p_correct_answer > jsonb_array_length(p_options)
     or nullif(trim(p_prompt), '') is null then
    raise exception 'Ongeldige vraag of antwoordopties.';
  end if;

  update public.quiz_questions
  set prompt = trim(p_prompt),
      options = p_options,
      correct_answer = p_correct_answer,
      time_limit = greatest(5, least(180, p_time_limit))
  where room_id = v_room.id and position = p_position;

  return public.get_host_state(p_code, p_host_token);
end;
$$;

create or replace function public.reset_quiz(p_code text, p_host_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $
declare
  v_room public.quiz_rooms%rowtype;
begin
  select * into v_room from public.quiz_rooms where code = upper(trim(p_code)) for update;
  if not found or not exists (
    select 1 from public.quiz_room_secrets s
    where s.room_id = v_room.id and s.host_token = p_host_token
  ) then raise exception 'Geen geldige quizmastertoegang.'; end if;

  -- Clear all answers and teams; team secrets are removed by ON DELETE CASCADE.
  delete from public.quiz_submissions where room_id = v_room.id;
  delete from public.quiz_teams where room_id = v_room.id;

  update public.quiz_rooms set status = 'lobby', question_index = -1 where id = v_room.id;
  return public.get_quiz_state(p_code);
end;
$;

-- Add a new question to an existing quiz (only while the room is still in the lobby).
create or replace function public.append_quiz_question(
  p_code text, p_host_token text, p_prompt text, p_options jsonb,
  p_correct_answer integer, p_time_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $
declare
  v_room public.quiz_rooms%rowtype;
  v_position integer;
begin
  select * into v_room
  from public.quiz_rooms
  where code = upper(trim(p_code))
  for update;

  if not found or not exists (
    select 1 from public.quiz_room_secrets s
    where s.room_id = v_room.id and s.host_token = p_host_token
  ) then
    raise exception 'Geen geldige quizmastertoegang.';
  end if;

  if v_room.status <> 'lobby' or v_room.question_index <> -1 then
    raise exception 'Nieuwe vragen toevoegen kan alleen voordat de quiz is gestart.';
  end if;

  if v_room.question_count >= 100 then
    raise exception 'Het maximum van 100 vragen is bereikt.';
  end if;

  if nullif(trim(p_prompt), '') is null then
    raise exception 'Vul een vraagtekst in.';
  end if;

  if jsonb_typeof(p_options) is distinct from 'array' then
    raise exception 'Antwoordopties moeten een lijst zijn.';
  end if;

  if jsonb_array_length(p_options) not between 2 and 6 then
    raise exception 'Een vraag moet 2 tot 6 antwoordopties hebben.';
  end if;

  if p_correct_answer is null or p_correct_answer < 1
     or p_correct_answer > jsonb_array_length(p_options) then
    raise exception 'Kies een geldig nummer voor het juiste antwoord.';
  end if;

  v_position := v_room.question_count;

  insert into public.quiz_questions (
    room_id, position, prompt, options, time_limit, correct_answer
  ) values (
    v_room.id, v_position, trim(p_prompt), p_options,
    greatest(5, least(180, coalesce(p_time_limit, 20))),
    p_correct_answer
  );

  update public.quiz_rooms
  set question_count = question_count + 1
  where id = v_room.id;

  return public.get_host_state(p_code, p_host_token);
end;
$;

revoke all on function public.append_quiz_question(text, text, text, jsonb, integer, integer) from public;
grant execute on function public.append_quiz_question(text, text, text, jsonb, integer, integer) to anon, authenticated;

-- Expose only the RPC entry points; private tables remain unavailable through REST.
revoke all on function public.create_quiz_room(text, jsonb) from public;
revoke all on function public.join_quiz_room(text, text) from public;
revoke all on function public.get_quiz_state(text) from public;
revoke all on function public.get_host_state(text, text) from public;
revoke all on function public.advance_quiz(text, text) from public;
revoke all on function public.submit_quiz_answer(text, uuid, text, integer) from public;
revoke all on function public.update_quiz_question(text, text, integer, text, jsonb, integer, integer) from public;
revoke all on function public.reset_quiz(text, text) from public;

grant execute on function public.create_quiz_room(text, jsonb) to anon, authenticated;
grant execute on function public.join_quiz_room(text, text) to anon, authenticated;
grant execute on function public.get_quiz_state(text) to anon, authenticated;
grant execute on function public.get_host_state(text, text) to anon, authenticated;
grant execute on function public.advance_quiz(text, text) to anon, authenticated;
grant execute on function public.submit_quiz_answer(text, uuid, text, integer) to anon, authenticated;
grant execute on function public.update_quiz_question(text, text, integer, text, jsonb, integer, integer) to anon, authenticated;
grant execute on function public.reset_quiz(text, text) to anon, authenticated;

-- Supabase Realtime: room changes and score/team changes are visible live.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'quiz_rooms') then
      alter publication supabase_realtime add table public.quiz_rooms;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'quiz_teams') then
      alter publication supabase_realtime add table public.quiz_teams;
    end if;
  end if;
end $$;
