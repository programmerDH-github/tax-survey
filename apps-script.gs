// =====================================================
// Google Apps Script — 설문 폼 → 구글 스프레드시트 저장
// =====================================================
// 사용 방법:
//   1. Google Sheets 새 문서 생성
//   2. 확장 프로그램 > Apps Script 열기
//   3. 이 코드 전체 붙여넣기
//   4. 저장 후 [배포] > [새 배포] > 유형: 웹 앱
//   5. 액세스 권한: "모든 사용자" 로 설정 후 배포
//   6. 배포 URL을 index.html 의 SCRIPT_URL 에 붙여넣기
//
// ※ 값은 시트 1행의 "제목"을 보고 같은 이름의 열에 들어갑니다.
//   열 순서를 바꾸거나 비고·진행상태 같은 열을 추가해도 괜찮습니다.
//   단, 아래 FIELD_HEADERS 의 제목 글자는 시트와 똑같아야 합니다.

const SHEET_NAME = '2026년 귀속';
const SPREADSHEET_ID = '1s4C65OXYC_fDKB7aoGhSqYpEP3Vm5ifA2oMmn9vvbvA';

// 폼 값 → 시트 열 제목 (모두 시트에 있어야 함)
const FIELD_HEADERS = {
  name: '대표자',
  residentId: '주민등록번호',
  hometaxId: '아이디',
  hometaxPw: '비밀번호',
  phone: '연락처',
  source: '유입경로',
  timestamp: '제출시각',
  bank: '은행명',
  account: '계좌번호',
  memo: '추가문의사항',
};

// 체크박스를 넣을 열 (시트에 있으면 넣고, 없으면 건너뜀)
const CHECKBOX_HEADERS = ['1차 안내(통화)'];

// 앞자리 0이 사라지지 않도록 텍스트로 고정할 열
const TEXT_HEADERS = ['주민등록번호', '아이디', '비밀번호', '연락처', '계좌번호'];

// 새 시트를 만들 때 쓰는 기본 열 구성
const COLUMNS = [
  '대표자',
  '주민등록번호',
  '아이디',
  '비밀번호',
  '연락처',
  '유입경로',
  '제출시각',
  '은행명',
  '계좌번호',
  '1차 안내(통화)',
  '추가문의사항',
];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const sheet = getOrCreateSheet();
    const data = JSON.parse(e.postData.contents);
    const headers = getHeaders(sheet);

    const missing = Object.values(FIELD_HEADERS).filter(h => headers.indexOf(h) < 0);
    if (missing.length) {
      throw new Error('시트에 다음 열 제목이 없습니다: ' + missing.join(', '));
    }

    const row = headers.map(() => '');
    Object.keys(FIELD_HEADERS).forEach(key => {
      row[headers.indexOf(FIELD_HEADERS[key])] = data[key] || '';
    });
    if (!data.timestamp) {
      row[headers.indexOf(FIELD_HEADERS.timestamp)] = new Date().toLocaleString('ko-KR');
    }

    const r = sheet.getLastRow() + 1;
    TEXT_HEADERS.forEach(h => {
      const c = headers.indexOf(h);
      if (c >= 0) sheet.getRange(r, c + 1).setNumberFormat('@');
    });
    sheet.getRange(r, 1, 1, headers.length).setValues([row]);
    CHECKBOX_HEADERS.forEach(h => {
      const c = headers.indexOf(h);
      if (c >= 0) sheet.getRange(r, c + 1).insertCheckboxes();
    });

    return ContentService
      .createTextOutput(JSON.stringify({ status: 'success' }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: 'error', message: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function getHeaders(sheet) {
  return sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map(h => String(h).trim());
}

function getOrCreateSheet() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(COLUMNS);
    sheet.getRange(1, 1, 1, COLUMNS.length)
      .setFontWeight('bold')
      .setBackground('#4a9068')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

// 조건부 서식 설정 — 최초 1회만 실행
// '1차 안내(통화)' 체크 시 해당 행 전체를 초록색으로 표시
function setupConditionalFormatting() {
  const sheet = getOrCreateSheet();
  const headers = getHeaders(sheet);
  const c = headers.indexOf('1차 안내(통화)');
  if (c < 0) throw new Error("시트에 '1차 안내(통화)' 열이 없습니다.");

  const col = sheet.getRange(1, c + 1).getA1Notation().replace(/\d+/g, '');
  const range = sheet.getRange(2, 1, 999, headers.length);

  const rule = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$' + col + '2=TRUE')
    .setBackground('#d9f7e2')
    .setFontColor('#276221')
    .setRanges([range])
    .build();

  const rules = sheet.getConditionalFormatRules();
  rules.push(rule);
  sheet.setConditionalFormatRules(rules);

  Logger.log('조건부 서식 설정 완료 (' + col + '열 기준)');
}

// 디버깅용 — 스프레드시트 연결 확인
function debugSheet() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  Logger.log('스프레드시트 이름: ' + ss.getName());
  const sheets = ss.getSheets().map(s => s.getName());
  Logger.log('모든 시트 목록: ' + sheets.join(', '));
  const sheet = ss.getSheetByName(SHEET_NAME);
  Logger.log('시트 찾음: ' + (sheet !== null));
  if (sheet) {
    Logger.log('마지막 행: ' + sheet.getLastRow());
    Logger.log('열 제목: ' + getHeaders(sheet).join(' | '));
  }
}

// 테스트용 — Apps Script 편집기에서 직접 실행 가능
function testPost() {
  const mockEvent = {
    postData: {
      contents: JSON.stringify({
        timestamp: new Date().toLocaleString('ko-KR'),
        name: '이동훈',
        residentId: '930804-1234567',
        hometaxId: 'test_id',
        hometaxPw: 'test_pw',
        phone: '010-1234-5678',
        source: '검색',
        bank: '기업은행',
        account: '01012345678',
        memo: '이동훈의 테스트 제출입니다.',
      }),
    },
  };
  const result = doPost(mockEvent);
  Logger.log(result.getContent());
}
