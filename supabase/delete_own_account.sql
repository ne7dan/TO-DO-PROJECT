-- Удаление своего аккаунта из приложения.
-- Supabase → SQL Editor → вставь всё → Run.
-- Стирает цели, привычки, устройства, профиль и саму учётную запись.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = v_uid;

  if v_email is not null then
    begin
      delete from public.login_lockouts
      where login_key = lower(trim(v_email));
    exception
      when undefined_table then
        null;
    end;
  end if;

  delete from public.todos where user_id = v_uid;
  delete from public.habits where user_id = v_uid;
  delete from public.user_devices where user_id = v_uid;
  delete from public.user_streak_state where user_id = v_uid;
  delete from public.profiles where id = v_uid;

  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
revoke all on function public.delete_own_account() from anon;
grant execute on function public.delete_own_account() to authenticated;

notify pgrst, 'reload schema';
