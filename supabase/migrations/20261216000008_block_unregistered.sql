-- =====================================================================
-- 008 미등록 이메일 계정 생성 차단 — DB 2중 안전장치
--
-- 문제: 로그인 화면에 잘못 입력한(명부에 없는) 이메일로 auth 계정이 생성됨.
--       Auth Hook(hook_before_user_created)은 대시보드 설정에 의존하므로, 연결이 빠지거나
--       해제되면 차단이 사라진다.
-- 해결: auth.users 에 행이 들어가기 직전(BEFORE INSERT) DB 트리거가 명부를 확인해,
--       명부에 없거나 사용 중지된 이메일이면 계정 생성을 거부한다.
--       (Hook 설정과 무관하게 항상 동작. 007 의 '자동 확인' 기능은 그대로 유지)
-- 영향: Supabase 대시보드 Authentication → Add user 로도 명부에 없는 계정은 만들 수 없다.
--       → 사용자는 반드시 웹 '사용자 관리' 화면에서 먼저 등록할 것.
-- SQL Editor 에서 한 번 실행.
-- =====================================================================

create or replace function private.confirm_registered_signup()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null
     or not exists (select 1 from public.app_users where email = lower(new.email) and active) then
    raise exception 'unregistered email: account creation blocked'
      using errcode = 'P0001', hint = '사용자 관리 화면에서 먼저 등록하세요.';
  end if;
  new.email_confirmed_at := coalesce(new.email_confirmed_at, now());
  new.encrypted_password := '';     -- 비밀번호 로그인 불가 (인증번호 전용)
  return new;
end $$;

-- 트리거는 007 에서 이미 생성됨 (함수만 교체). 007 을 건너뛴 경우를 위해 다시 연결
drop trigger if exists confirm_registered_signup on auth.users;
create trigger confirm_registered_signup before insert on auth.users
  for each row execute function private.confirm_registered_signup();

-- 점검: 명부와 연결되지 않은 auth 계정 (있으면 대시보드 Authentication → Users 에서 삭제)
select u.email, u.created_at
from auth.users u
left join public.app_users a on a.user_id = u.id
where a.email is null;
