-- 세 번째 지점 이름 변경: 호평점 → 광주점 (경기 광주시 벌원길 64-4)
-- 지점 코드 'HP'는 내부 키로 그대로 둔다 (모든 테이블이 참조하는 키라 바꾸지 않음).
-- public 스키마의 모든 테이블 텍스트 열에서 '호평'을 '광주'로 바꾼다
-- (지점명, 계좌 별칭, 통장 적요·거래처명, 분류 규칙, 고정비, 이상 거래 설명, 업로드 이력 파일명 등).
-- 요약 스냅샷은 summaries_dirty 트리거로 자동 재계산된다.

update public.stores
   set name = '광주점', address = '경기 광주시 벌원길 64-4'
 where code = 'HP';

do $$
declare
  c record;
  n bigint;
begin
  for c in
    select col.table_name, col.column_name
      from information_schema.columns col
      join information_schema.tables t
        on t.table_schema = col.table_schema and t.table_name = col.table_name
     where col.table_schema = 'public'
       and t.table_type = 'BASE TABLE'
       and col.data_type in ('text', 'character varying')
       and col.is_generated = 'NEVER'
  loop
    execute format(
      'update public.%I set %I = replace(%I, %L, %L) where %I like %L',
      c.table_name, c.column_name, c.column_name, '호평', '광주', c.column_name, '%호평%');
    get diagnostics n = row_count;
    if n > 0 then
      raise notice '%.%: % rows', c.table_name, c.column_name, n;
    end if;
  end loop;
end $$;

-- 확인: 남은 '호평'이 없어야 한다 (0 rows)
-- select name, address from public.stores where code = 'HP';
