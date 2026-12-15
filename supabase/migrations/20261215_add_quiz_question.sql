-- Add a new question to an existing quiz (only while the room is still in the lobby).
create or replace function public.append_quiz_question(
  p_code text, p_host_token text, p_prompt text, p_options jsonb,
  p_correct_answer integer, p_time_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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
$$;

revoke all on function public.append_quiz_question(text, text, text, jsonb, integer, integer) from public;
grant execute on function public.append_quiz_question(text, text, text, jsonb, integer, integer) to anon, authenticated;
