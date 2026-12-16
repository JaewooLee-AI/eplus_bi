-- =====================================================================
-- 006 사용자 관리 · 이메일 인증번호(OTP) 로그인
--   - app_users      : 경영관리(owner)가 등록하는 사용자 명부 (이메일 기준)
--   - profiles       : 기존 역할 테이블 (RLS 판정용) — app_users 에서 자동 동기화
--   - user_admin_log : 등록·변경·비활성화 감사 로그
--   - hook_before_user_created : 명부에 없는 이메일의 계정 생성을 차단 (Auth Hook)
--   - 비활성 사용자는 private.user_role() 이 null → 모든 데이터 0건
-- SQL Editor 에서 한 번 실행. 실행 후 대시보드에서 Auth Hook 연결 필요 (docs/02 참고)
-- =====================================================================

-- 1) profiles 에 활성 여부 ------------------------------------------------
alter table public.profiles add column if not exists active boolean not null default true;

create or replace function private.user_role()
returns text language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = (select auth.uid()) and active $$;

create or replace function private.user_store()
returns text language sql stable security definer set search_path = ''
as $$ select store_code from public.profiles where id = (select auth.uid()) and active $$;

-- 2) 사용자 명부 ------------------------------------------------------------
create table if not exists public.app_users (
  email         text primary key
                check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  display_name  text not null check (btrim(display_name) <> ''),
  role          text not null check (role in ('owner','finance','store_manager','marketing','md','consultant')),
  store_code    text references public.stores(code),
  active        boolean not null default true,
  user_id       uuid unique references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  check (role <> 'store_manager' or store_code is not null)
);
comment on table public.app_users is '사용자 명부 — 등록된 이메일만 인증번호 로그인 가능';

create table if not exists public.user_admin_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,
  actor_email text,
  action      text not null check (action in ('register','update','activate','deactivate','delete','first_login')),
  email       text not null,
  before      jsonb,
  after       jsonb
);
comment on table public.user_admin_log is '사용자 관리 감사 로그';
create index if not exists user_admin_log_at on public.user_admin_log (at desc);

-- 기존 사용자 이관 (profiles + auth.users)
insert into public.app_users (email, display_name, role, store_code, active, user_id)
select lower(u.email), p.display_name, p.role, p.store_code, p.active, p.id
from public.profiles p
join auth.users u on u.id = p.id
where u.email is not null
on conflict (email) do nothing;

-- 3) 명부 → profiles 동기화 + 감사 로그 + 마지막 경영관리자 보호 -------------
create or replace function private.app_users_sync()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_actor_email text;
  v_action text;
  v_uid uuid;
begin
  select email into v_actor_email from auth.users where id = v_actor;

  if tg_op = 'DELETE' then
    if old.user_id is not null then
      delete from public.profiles where id = old.user_id;
    end if;
    insert into public.user_admin_log (actor_id, actor_email, action, email, before)
    values (v_actor, v_actor_email, 'delete', old.email, to_jsonb(old) - 'user_id');
  else
    -- 이미 계정이 있는 이메일이면 연결
    v_uid := new.user_id;
    if v_uid is null then
      select id into v_uid from auth.users where lower(email) = new.email;
      if v_uid is not null then
        update public.app_users set user_id = v_uid where email = new.email;
      end if;
    end if;

    if v_uid is not null then
      insert into public.profiles (id, display_name, role, store_code, active)
      values (v_uid, new.display_name, new.role, new.store_code, new.active)
      on conflict (id) do update
        set display_name = excluded.display_name, role = excluded.role,
            store_code = excluded.store_code, active = excluded.active;
    end if;

    if tg_op = 'INSERT' then
      v_action := 'register';
    elsif old.active and not new.active then
      v_action := 'deactivate';
    elsif not old.active and new.active then
      v_action := 'activate';
    elsif (old.display_name, old.role, old.store_code) is distinct from (new.display_name, new.role, new.store_code) then
      v_action := 'update';
    end if;

    if v_action is not null then
      insert into public.user_admin_log (actor_id, actor_email, action, email, before, after)
      values (v_actor, v_actor_email, v_action, new.email,
              case when tg_op = 'UPDATE' then to_jsonb(old) - 'user_id' end, to_jsonb(new) - 'user_id');
    end if;
  end if;

  -- 활성 경영관리자(owner)가 최소 1명은 남아야 함
  if not exists (select 1 from public.app_users where role = 'owner' and active) then
    raise exception '활성 경영관리자가 최소 1명은 있어야 합니다.' using errcode = 'P0001';
  end if;
  return null;
end $$;

create or replace function private.app_users_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.email := lower(btrim(new.email));
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
  else
    new.email := old.email;            -- 이메일은 변경 불가 (삭제 후 재등록)
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  if new.role <> 'store_manager' then new.store_code := null; end if;
  return new;
end $$;

drop trigger if exists app_users_touch on public.app_users;
create trigger app_users_touch before insert or update on public.app_users
  for each row execute function private.app_users_touch();

drop trigger if exists app_users_sync on public.app_users;
create trigger app_users_sync after insert or update or delete on public.app_users
  for each row execute function private.app_users_sync();

-- 4) 신규 auth 계정 생성 시 명부와 연결 (첫 로그인) ----------------------------
create or replace function private.link_new_auth_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare r public.app_users;
begin
  select * into r from public.app_users where email = lower(new.email);
  if found then
    update public.app_users set user_id = new.id where email = r.email;   -- sync 트리거가 profiles 생성
    insert into public.user_admin_log (action, email) values ('first_login', r.email);
  end if;
  return new;
end $$;

drop trigger if exists link_new_auth_user on auth.users;
create trigger link_new_auth_user after insert on auth.users
  for each row execute function private.link_new_auth_user();

-- 5) Auth Hook: 명부에 없는(또는 비활성) 이메일은 계정 생성 거부 ----------------
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from public.app_users
    where email = lower(btrim(event->'user'->>'email')) and active
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', '등록되지 않은 사용자입니다.'));
end $$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- 6) 관리 화면용: 최근 로그인 시각 (경영관리자만) -----------------------------
create or replace function public.app_user_signins()
returns table (email text, last_sign_in_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.email, u.last_sign_in_at
  from public.app_users a
  join auth.users u on u.id = a.user_id
  where (select private.user_role()) = 'owner'
$$;
revoke execute on function public.app_user_signins() from public, anon;
grant execute on function public.app_user_signins() to authenticated;

-- 7) RLS -------------------------------------------------------------------
alter table public.app_users enable row level security;
alter table public.user_admin_log enable row level security;

drop policy if exists "owner_all" on public.app_users;
create policy "owner_all" on public.app_users for all to authenticated
  using      ((select private.user_role()) = 'owner')
  with check ((select private.user_role()) = 'owner');

drop policy if exists "owner_read" on public.user_admin_log;
create policy "owner_read" on public.user_admin_log for select to authenticated
  using ((select private.user_role()) = 'owner');

revoke all on public.app_users, public.user_admin_log from anon;
grant select, insert, update, delete on public.app_users to authenticated;
grant select on public.user_admin_log to authenticated;
grant all on public.app_users, public.user_admin_log to service_role;

-- profiles 는 명부를 통해서만 변경 (직접 쓰기 정책 없음 = 기존과 동일)

notify pgrst, 'reload schema';
