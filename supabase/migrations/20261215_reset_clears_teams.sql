-- Reset a quiz to a clean lobby: delete submissions and teams.
create or replace function public.reset_quiz(p_code text, p_host_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.quiz_rooms%rowtype;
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

  delete from public.quiz_submissions where room_id = v_room.id;
  delete from public.quiz_teams where room_id = v_room.id;

  update public.quiz_rooms
  set status = 'lobby', question_index = -1
  where id = v_room.id;

  return public.get_quiz_state(p_code);
end;
$$;
