-- =====================================================================
-- 020 · Open API 키 설정 (Supabase Vault 암호화 저장) — 설정 > API 설정 화면
--
--  - api_settings : 키 목록·상태 (값은 저장하지 않음 — 끝 4자리, 저장 시각, 마지막 연결 시험 결과만)
--  - 실제 값       : vault.secrets (이름 'api:<키 이름>') 에 암호화 저장
--
--  권한
--    · 화면(경영관리 owner): 목록 조회, 키 저장·삭제, 연결 시험용 단건 조회(서버에서만 사용)
--    · 배치 스크립트(service_role): 전체 키 조회 (scripts/apikeys.py), .env 키 1회 가져오기 (scripts/push_api_keys.py)
--    · 그 외 역할·anon: 접근 불가
-- =====================================================================

create table if not exists public.api_settings (
  name            text primary key,
  provider        text not null,                 -- data_go_kr / sgis / kamis / gemini
  label           text not null,
  is_secret       boolean not null default true, -- false = 일반 설정값 (예: Gemini 모델 이름)
  plain_value     text,                          -- is_secret = false 일 때만
  masked          text,                          -- 끝 4자리 (예: ••••1a2b)
  updated_at      timestamptz,
  updated_by      text,
  last_check_at   timestamptz,
  last_check_ok   boolean,
  last_check_msg  text,
  sort_order      smallint not null default 0
);
comment on table public.api_settings is 'Open API 키 목록·상태 (값은 vault 에 암호화 저장)';

insert into public.api_settings (name, provider, label, is_secret, sort_order) values
  ('DATA_GO_KR_KEY',  'data_go_kr', '공공데이터포털 일반 인증키 (Decoding)', true, 10),
  ('SGIS_SERVICE_ID', 'sgis',       'SGIS 서비스 ID',                       true, 20),
  ('SGIS_SECRET_KEY', 'sgis',       'SGIS 보안 Key',                        true, 21),
  ('KAMIS_CERT_KEY',  'kamis',      'KAMIS 인증키 (cert_key)',              true, 30),
  ('KAMIS_CERT_ID',   'kamis',      'KAMIS 요청자 ID (cert_id)',            true, 31),
  ('GEMINI_API_KEY',  'gemini',     'Gemini API 키',                        true, 40),
  ('GEMINI_MODEL',    'gemini',     'Gemini 모델',                          false, 41)
on conflict (name) do nothing;

alter table public.api_settings enable row level security;
drop policy if exists api_settings_read on public.api_settings;
create policy api_settings_read on public.api_settings
  for select to authenticated using ((select private.user_role()) = 'owner');
revoke all on public.api_settings from anon, authenticated;
grant select on public.api_settings to authenticated;
grant all on public.api_settings to service_role;

-- ---------------------------------------------------------------- 저장·삭제 (owner)
create or replace function public.set_api_setting(p_name text, p_value text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_secret boolean;
  v_id     uuid;
  v_val    text := nullif(btrim(coalesce(p_value, '')), '');
  v_by     text;
begin
  if coalesce((select auth.role()), '') <> 'service_role'
     and (select private.user_role()) is distinct from 'owner' then
    raise exception 'API 설정은 경영관리만 바꿀 수 있습니다' using errcode = '42501';
  end if;
  select is_secret into v_secret from public.api_settings where name = p_name;
  if not found then
    raise exception '알 수 없는 설정 이름입니다: %', p_name using errcode = 'P0001';
  end if;
  select coalesce((select display_name from public.profiles where id = (select auth.uid())), '스크립트') into v_by;

  if not v_secret then
    update public.api_settings
       set plain_value = v_val, masked = null, updated_at = now(), updated_by = v_by
     where name = p_name;
    return;
  end if;

  select id into v_id from vault.secrets where name = 'api:' || p_name;
  if v_val is null then
    if v_id is not null then
      delete from vault.secrets where id = v_id;
    end if;
    update public.api_settings
       set masked = null, updated_at = now(), updated_by = v_by,
           last_check_at = null, last_check_ok = null, last_check_msg = null
     where name = p_name;
    return;
  end if;

  if v_id is null then
    perform vault.create_secret(v_val, 'api:' || p_name, 'E플러스마트 BI Open API 키');
  else
    perform vault.update_secret(v_id, v_val);
  end if;
  update public.api_settings
     set masked = '••••' || right(v_val, 4), updated_at = now(), updated_by = v_by,
         last_check_at = null, last_check_ok = null, last_check_msg = null
   where name = p_name;
end;
$$;

-- ---------------------------------------------------------------- 연결 시험용 단건 조회 (owner, 서버 액션에서만 사용)
create or replace function public.get_api_setting(p_name text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_secret boolean;
  v_plain  text;
  v_val    text;
begin
  if (select private.user_role()) is distinct from 'owner' then
    raise exception 'API 설정은 경영관리만 볼 수 있습니다' using errcode = '42501';
  end if;
  select is_secret, plain_value into v_secret, v_plain from public.api_settings where name = p_name;
  if not found then return null; end if;
  if not v_secret then return v_plain; end if;
  select decrypted_secret into v_val from vault.decrypted_secrets where name = 'api:' || p_name;
  return v_val;
end;
$$;

-- ---------------------------------------------------------------- 연결 시험 결과 기록 (owner 또는 배치)
create or replace function public.record_api_check(p_name text, p_ok boolean, p_msg text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce((select auth.role()), '') <> 'service_role'
     and (select private.user_role()) is distinct from 'owner' then
    raise exception '권한이 없습니다' using errcode = '42501';
  end if;
  update public.api_settings
     set last_check_at = now(), last_check_ok = p_ok, last_check_msg = left(p_msg, 500)
   where name = p_name;
end;
$$;

-- ---------------------------------------------------------------- 배치 스크립트용 전체 조회 (service_role 만)
create or replace function public.get_api_settings_all()
returns table (name text, value text)
language sql stable security definer set search_path = ''
as $$
  select s.name,
         case when s.is_secret then d.decrypted_secret else s.plain_value end
    from public.api_settings s
    left join vault.decrypted_secrets d on d.name = 'api:' || s.name
$$;

revoke all on function public.set_api_setting(text, text) from public, anon;
revoke all on function public.get_api_setting(text) from public, anon;
revoke all on function public.record_api_check(text, boolean, text) from public, anon;
revoke all on function public.get_api_settings_all() from public, anon, authenticated;
grant execute on function public.set_api_setting(text, text) to authenticated, service_role;
grant execute on function public.get_api_setting(text) to authenticated;
grant execute on function public.record_api_check(text, boolean, text) to authenticated, service_role;
grant execute on function public.get_api_settings_all() to service_role;
