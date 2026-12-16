-- =====================================================================
-- 007 첫 로그인 개선 — 등록된 이메일은 계정 생성 즉시 '이메일 확인 완료'
--
-- 문제: 처음 로그인하는 사용자는 Supabase 가 '가입 확인(Confirm signup)' 메일을 보내고,
--       확인 전까지는 [다시 받기]를 눌러도 계속 가입 확인 메일이 감 → 링크/빈 메일로 혼선.
-- 해결: 명부(app_users)에 등록·활성인 이메일로 계정이 만들어질 때 DB 에서 바로 확인 처리.
--       → 두 번째 발송부터는 항상 'Magic Link' 템플릿(인증번호)으로 발송됨.
--       본인 확인은 메일로 받은 인증번호 입력으로 이루어지므로 보안 수준은 같다.
-- 보안: 확인 처리와 함께 비밀번호를 비워 둔다. (누군가 등록된 이메일로 비밀번호 가입을
--       시도해도 그 비밀번호로는 로그인할 수 없음 — 인증번호 로그인 전용)
-- SQL Editor 에서 한 번 실행.
-- =====================================================================

create or replace function private.confirm_registered_signup()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.app_users where email = lower(new.email) and active) then
    new.email_confirmed_at := coalesce(new.email_confirmed_at, now());
    new.encrypted_password := '';     -- 비밀번호 로그인 불가 (인증번호 전용)
  end if;
  return new;
end $$;

drop trigger if exists confirm_registered_signup on auth.users;
create trigger confirm_registered_signup before insert on auth.users
  for each row execute function private.confirm_registered_signup();

-- 이미 만들어졌지만 아직 확인되지 않은 등록 사용자 정리 (예: 첫 로그인 중 멈춘 계정)
update auth.users u
set email_confirmed_at = now()
from public.app_users a
where a.user_id = u.id and a.active and u.email_confirmed_at is null;
