// Open Location Code(Plus Code) 디코더 - 표준 알고리즘(Google Open Location Code 명세)만 쓴다.
// 축약형(Short code)은 기준 위치가 있어야 해석되므로 지원하지 않는다(사용자 GPS 등으로 대체하지 않음) -
// '+' 앞에 최소 8자(전체 코드)가 있어야만 해석한다.

const CODE_ALPHABET = '23456789CFGHJMPQRVWX';
const ENCODING_BASE = CODE_ALPHABET.length; // 20
const LATITUDE_MAX = 90;
const LONGITUDE_MAX = 180;
const PAIR_CODE_LENGTH = 10;
const GRID_COLUMNS = 4;
const GRID_ROWS = 5;
const PAIR_PRECISION = 8000; // 20^3
const PAIR_FIRST_PLACE_VALUE = 160000; // 20^4
const GRID_LAT_FIRST_PLACE_VALUE = 625; // 5^4
const GRID_LNG_FIRST_PLACE_VALUE = 256; // 4^4
const FINAL_LAT_PRECISION = 25000000; // 8000 * 5^5
const FINAL_LNG_PRECISION = 8192000; // 8000 * 4^5

// 성공: { latitude, longitude }. 실패: { error: '사람이 읽을 안내문' }.
export function decodePlusCode(input) {
  if (typeof input !== 'string' || !input.trim()) return { error: 'Plus Code를 입력하세요.' };
  const raw = input.trim().toUpperCase();
  if (!raw.includes('+')) {
    return { error: '전체 Plus Code가 아닙니다("+"가 없습니다). 지역 접두부가 포함된 전체 코드를 입력하세요.' };
  }
  const withoutPlus = raw.replace(/\+/g, '');
  if (withoutPlus.length < 8) {
    return { error: '축약형 Plus Code는 지원하지 않습니다(기준 위치가 필요함). 전체 코드(8자 이상 + 기호 앞부분)를 입력하세요.' };
  }
  const code = withoutPlus.replace(/0+$/, '');
  if (code.length < 2 || code.length % 2 !== 0 && code.length <= PAIR_CODE_LENGTH) {
    return { error: 'Plus Code 형식이 올바르지 않습니다.' };
  }
  for (const ch of code) {
    if (CODE_ALPHABET.indexOf(ch) === -1) return { error: `Plus Code에 올바르지 않은 문자가 있습니다: ${ch}` };
  }

  let normalLat = -LATITUDE_MAX * PAIR_PRECISION;
  let normalLng = -LONGITUDE_MAX * PAIR_PRECISION;
  let gridLat = 0;
  let gridLng = 0;
  let pv = PAIR_FIRST_PLACE_VALUE;
  const pairLen = Math.min(code.length, PAIR_CODE_LENGTH);

  for (let i = 0; i < pairLen; i += 2) {
    normalLat += CODE_ALPHABET.indexOf(code.charAt(i)) * pv;
    if (i + 1 < pairLen) normalLng += CODE_ALPHABET.indexOf(code.charAt(i + 1)) * pv;
    if (i + 2 < pairLen) pv /= ENCODING_BASE;
  }
  let latPrecision = pv / PAIR_PRECISION;
  let lngPrecision = pv / PAIR_PRECISION;

  if (code.length > PAIR_CODE_LENGTH) {
    let rowpv = GRID_LAT_FIRST_PLACE_VALUE;
    let colpv = GRID_LNG_FIRST_PLACE_VALUE;
    const gridLen = Math.min(code.length - PAIR_CODE_LENGTH, 5);
    for (let i = 0; i < gridLen; i++) {
      const idx = CODE_ALPHABET.indexOf(code.charAt(PAIR_CODE_LENGTH + i));
      const row = Math.floor(idx / GRID_COLUMNS);
      const col = idx % GRID_COLUMNS;
      gridLat += row * rowpv;
      gridLng += col * colpv;
      if (i < gridLen - 1) { rowpv /= GRID_ROWS; colpv /= GRID_COLUMNS; }
    }
    latPrecision = rowpv / FINAL_LAT_PRECISION;
    lngPrecision = colpv / FINAL_LNG_PRECISION;
  }

  const lat = normalLat / PAIR_PRECISION + gridLat / FINAL_LAT_PRECISION;
  const lng = normalLng / PAIR_PRECISION + gridLng / FINAL_LNG_PRECISION;
  const latitude = Math.min(lat + latPrecision / 2, LATITUDE_MAX);
  const longitude = lng + lngPrecision / 2;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { error: 'Plus Code를 해석할 수 없습니다.' };
  return { latitude, longitude };
}
