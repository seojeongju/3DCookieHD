-- 1501020113_16v3(3D형상모델링작업)에 잘못 들어간 19v 요소를
-- 16v 공식 요소로 되돌린다.
-- 1501020113_16v3.1 3D형상모델링 작업 준비하기
-- 1501020113_16v3.2 3D형상모델링 작업하기

UPDATE ncs_units
SET elements_json = '[{"code":"1501020113_16v3.1","name":"3D형상모델링 작업 준비하기"},{"code":"1501020113_16v3.2","name":"3D형상모델링 작업하기"}]'
WHERE code = '1501020113_16v3';

DELETE FROM ncs_elements
WHERE ncs_unit_id = (SELECT id FROM ncs_units WHERE code = '1501020113_16v3')
  AND code NOT LIKE '1501020113_16v3%';

INSERT INTO ncs_elements (ncs_unit_id, code, name)
SELECT u.id, '1501020113_16v3.1', '3D형상모델링 작업 준비하기'
FROM ncs_units u
WHERE u.code = '1501020113_16v3'
  AND NOT EXISTS (
    SELECT 1 FROM ncs_elements e WHERE e.ncs_unit_id = u.id AND e.code = '1501020113_16v3.1'
  );

INSERT INTO ncs_elements (ncs_unit_id, code, name)
SELECT u.id, '1501020113_16v3.2', '3D형상모델링 작업하기'
FROM ncs_units u
WHERE u.code = '1501020113_16v3'
  AND NOT EXISTS (
    SELECT 1 FROM ncs_elements e WHERE e.ncs_unit_id = u.id AND e.code = '1501020113_16v3.2'
  );
