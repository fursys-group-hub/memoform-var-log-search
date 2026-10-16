-- 원료 중량 단위를 kg로 고정한다. 질량 단위(g/t)로 저장된 기존 값만 kg로 변환하고,
-- WHERE unit='g'/'t' 조건으로만 걸려 있어 다시 실행해도 이미 'kg'인 행은 다시 걸리지 않는다(중복 변환 안전).
-- 부피/개수 등 질량이 아닌 단위는 이 조건에 걸리지 않으므로 건드리지 않는다.
UPDATE materials SET unit = 'kg' WHERE unit = 'g';
UPDATE materials SET unit = 'kg' WHERE unit = 't';

UPDATE recipe_materials SET amount = amount / 1000.0, unit = 'kg' WHERE unit = 'g';
UPDATE recipe_materials SET amount = amount * 1000.0, unit = 'kg' WHERE unit = 't';

UPDATE production_materials SET amount = amount / 1000.0, unit = 'kg' WHERE unit = 'g';
UPDATE production_materials SET amount = amount * 1000.0, unit = 'kg' WHERE unit = 't';

UPDATE material_components SET amount = amount / 1000.0, unit = 'kg' WHERE unit = 'g';
UPDATE material_components SET amount = amount * 1000.0, unit = 'kg' WHERE unit = 't';

UPDATE recipe_sub_components SET amount = amount / 1000.0, unit = 'kg' WHERE unit = 'g';
UPDATE recipe_sub_components SET amount = amount * 1000.0, unit = 'kg' WHERE unit = 't';

UPDATE production_sub_components SET amount = amount / 1000.0, unit = 'kg' WHERE unit = 'g';
UPDATE production_sub_components SET amount = amount * 1000.0, unit = 'kg' WHERE unit = 't';
