// =====================================================
// Google Apps Script — 종합소득세 접수 폼 → 구글 스프레드시트 저장
// =====================================================
// 처음 설치:
//   1. 확장 프로그램 > Apps Script 열기 → 이 코드 전체 붙여넣기 → 저장
//   2. [배포] > [새 배포] > 유형: 웹 앱, 액세스 권한 "모든 사용자"
//      (이미 배포돼 있으면 [배포 관리] > 수정 > 새 버전)
//   3. 배포 URL을 index.html 의 SCRIPT_URL 에 붙여넣기
//   4. setupWorkflow 를 한 번 실행 (열 추가·드롭다운·자동기록·현황판 세팅)
//
// 업무 흐름 (진행상태):
//   접수 → (통화 담당 선택 = 연락완료) → 수임 → 신고완료
//                                     ↘ 미수임 (+ 미수임 사유)
//
// ※ 값은 시트 1행의 "제목"을 보고 같은 이름의 열에 들어갑니다.
//   열 순서를 바꾸거나 열을 추가해도 괜찮지만, 제목 글자는 아래와 같아야 합니다.

const SHEET_NAME = '2026년 귀속';
const DASHBOARD_NAME = '현황판';
const SPREADSHEET_ID = '1s4C65OXYC_fDKB7aoGhSqYpEP3Vm5ifA2oMmn9vvbvA';

const STAFF = ['이슬', '조동현', '김민규'];
const STATUS_OPTIONS = ['접수', '연락완료', '수임', '신고완료', '미수임'];
const PAYMENT_OPTIONS = ['미입금', '입금완료', '미진행'];
const NO_FILING_REASONS = ['단순 문의', '수수료 부담', '직접 신고', '다른 세무사 이용', '연락 두절', '기타'];

// 열 제목
const H = {
  name: '대표자',
  residentId: '주민등록번호',
  hometaxId: '아이디',
  hometaxPw: '비밀번호',
  phone: '연락처',
  source: '유입경로',
  timestamp: '제출시각',
  bank: '은행명',
  account: '계좌번호',
  called: '1차 안내(통화)',
  caller: '통화 담당',
  calledAt: '통화일시',
  memo: '추가문의사항',
  status: '진행상태',
  reason: '미수임 사유',
  payment: '입금여부',
  fee: '수수료',
};

// 폼에서 받는 값 → 열 (모두 시트에 있어야 함)
const FORM_FIELDS = ['name', 'residentId', 'hometaxId', 'hometaxPw', 'phone',
  'source', 'timestamp', 'bank', 'account', 'memo'];

// 앞자리 0이 사라지지 않도록 텍스트로 고정할 열
const TEXT_HEADERS = [H.residentId, H.hometaxId, H.hometaxPw, H.phone, H.account];

// 새 시트를 만들 때 쓰는 기본 열 구성
const COLUMNS = [
  H.name, H.residentId, H.hometaxId, H.hometaxPw, H.phone, H.source,
  H.timestamp, H.bank, H.account, H.called, H.caller, H.calledAt, H.memo,
  '비고', '안내 내용', H.status, H.reason, H.payment, H.fee,
];

// =====================================================
// 접수 (웹앱)
// =====================================================
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const sheet = getOrCreateSheet();
    const data = JSON.parse(e.postData.contents);
    const headers = getHeaders(sheet);

    const missing = FORM_FIELDS.map(k => H[k]).filter(h => headers.indexOf(h) < 0);
    if (missing.length) {
      throw new Error('시트에 다음 열 제목이 없습니다: ' + missing.join(', '));
    }

    const row = headers.map(() => '');
    FORM_FIELDS.forEach(k => {
      row[headers.indexOf(H[k])] = data[k] || '';
    });
    if (!data.timestamp) {
      row[headers.indexOf(H.timestamp)] = new Date().toLocaleString('ko-KR');
    }
    if (headers.indexOf(H.status) >= 0) row[headers.indexOf(H.status)] = '접수';

    const r = sheet.getLastRow() + 1;
    TEXT_HEADERS.forEach(h => {
      const c = headers.indexOf(h);
      if (c >= 0) sheet.getRange(r, c + 1).setNumberFormat('@');
    });
    sheet.getRange(r, 1, 1, headers.length).setValues([row]);
    const calledCol = headers.indexOf(H.called);
    if (calledCol >= 0) sheet.getRange(r, calledCol + 1).insertCheckboxes();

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

// =====================================================
// 시트 편집 시 자동 기록 (setupWorkflow 가 트리거를 설치)
//   - '통화 담당'에서 이름 선택 → 1차 안내 체크 + 통화일시 기록 + 진행상태 '연락완료'
//   - '1차 안내(통화)' 직접 체크 → 통화일시 기록 + 진행상태 '연락완료'
// =====================================================
function onSheetEdit(e) {
  const range = e.range;
  const sheet = range.getSheet();
  if (sheet.getName() !== SHEET_NAME) return;
  if (range.getRow() < 2 || range.getNumRows() > 1 || range.getNumColumns() > 1) return;

  const headers = getHeaders(sheet);
  const header = headers[range.getColumn() - 1];
  const value = range.getValue();
  const r = range.getRow();

  const markCalled = () => {
    const at = headers.indexOf(H.calledAt);
    if (at >= 0 && !sheet.getRange(r, at + 1).getValue()) {
      sheet.getRange(r, at + 1).setValue(
        Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'));
    }
    const st = headers.indexOf(H.status);
    if (st >= 0) {
      const cell = sheet.getRange(r, st + 1);
      if (!cell.getValue() || cell.getValue() === '접수') cell.setValue('연락완료');
    }
  };

  if (header === H.caller && value) {
    const c = headers.indexOf(H.called);
    if (c >= 0) sheet.getRange(r, c + 1).setValue(true);
    markCalled();
  } else if (header === H.called && value === true) {
    markCalled();
  }
}

// =====================================================
// 한 번 실행: 열 추가, 드롭다운, 서식, 자동기록 트리거, 현황판
// (여러 번 실행해도 중복 추가되지 않음. 현황판 탭은 새로 그려짐)
// =====================================================
function setupWorkflow() {
  const sheet = getOrCreateSheet();

  // 1) 빠진 열 추가
  ensureColumnAfter(sheet, H.caller, H.called);
  ensureColumnAfter(sheet, H.calledAt, H.caller);
  ensureColumnAfter(sheet, H.reason, H.status);
  [H.payment, H.fee].forEach(h => ensureColumnAfter(sheet, h, getHeaders(sheet).slice(-1)[0]));

  const headers = getHeaders(sheet);
  const col = h => headers.indexOf(h) + 1;
  const n = sheet.getMaxRows() - 1;
  const list = opts => SpreadsheetApp.newDataValidation()
    .requireValueInList(opts, true).setAllowInvalid(false).build();

  // 2) 드롭다운·형식
  sheet.getRange(2, col(H.caller), n, 1).clearDataValidations().setDataValidation(list(STAFF));
  sheet.getRange(2, col(H.calledAt), n, 1).clearDataValidations();
  sheet.getRange(2, col(H.status), n, 1).setDataValidation(list(STATUS_OPTIONS));
  sheet.getRange(2, col(H.reason), n, 1).clearDataValidations().setDataValidation(list(NO_FILING_REASONS));
  sheet.getRange(2, col(H.payment), n, 1).setDataValidation(list(PAYMENT_OPTIONS));
  TEXT_HEADERS.forEach(h => { if (col(h)) sheet.getRange(2, col(h), n, 1).setNumberFormat('@'); });

  // 3) 행 색상: 미수임은 회색 (1차 안내 체크 시 초록색보다 우선)
  const letter = c => sheet.getRange(1, c).getA1Notation().replace(/\d+/g, '');
  const calledLetter = letter(col(H.called));
  const statusLetter = letter(col(H.status));
  const rowRange = sheet.getRange(2, 1, n, headers.length);
  let rules = sheet.getConditionalFormatRules().filter(rule => {
    const cond = rule.getBooleanCondition();
    if (!cond || cond.getCriteriaType() !== SpreadsheetApp.BooleanCriteria.CUSTOM_FORMULA) return true;
    const f = String(cond.getCriteriaValues()[0]);
    // 예전 열 위치로 잘못 걸린 체크 규칙, 이전에 만든 미수임 규칙은 정리
    if (/^=\$[A-Z]+2=TRUE$/.test(f) && f !== '=$' + calledLetter + '2=TRUE') return false;
    if (f.indexOf('"미수임"') >= 0) return false;
    return true;
  });
  rules.unshift(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$' + statusLetter + '2="미수임"')
    .setBackground('#eeeeee').setFontColor('#888888')
    .setRanges([rowRange]).build());
  if (!rules.some(rule => {
    const cond = rule.getBooleanCondition();
    return cond && String(cond.getCriteriaValues()[0]) === '=$' + calledLetter + '2=TRUE';
  })) {
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$' + calledLetter + '2=TRUE')
      .setBackground('#d9f7e2').setFontColor('#276221')
      .setRanges([rowRange]).build());
  }
  sheet.setConditionalFormatRules(rules);

  // 4) 자동기록 트리거
  const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'onSheetEdit');
  if (!exists) {
    ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(SPREADSHEET_ID).onEdit().create();
  }

  // 5) 현황판
  setupDashboard();

  Logger.log('세팅 완료. 열 제목: ' + getHeaders(sheet).join(' | '));
}

// =====================================================
// 현황판 (수식으로 실시간 갱신)
// =====================================================
function setupDashboard() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = getOrCreateSheet();
  const headers = getHeaders(sheet);
  const need = [H.name, H.phone, H.source, H.timestamp, H.caller, H.calledAt,
    H.status, H.reason, H.payment, H.fee, H.memo];
  const missing = need.filter(h => headers.indexOf(h) < 0);
  if (missing.length) throw new Error('현황판에 필요한 열이 없습니다: ' + missing.join(', '));

  const Q = "'" + SHEET_NAME + "'";
  const L = h => sheet.getRange(1, headers.indexOf(h) + 1).getA1Notation().replace(/\d+/g, '');
  const R = h => Q + '!' + L(h) + '2:' + L(h);
  const lastLetter = sheet.getRange(1, headers.length).getA1Notation().replace(/\d+/g, '');

  let d = ss.getSheetByName(DASHBOARD_NAME);
  if (!d) d = ss.insertSheet(DASHBOARD_NAME, 0);
  d.clear();
  d.clearConditionalFormatRules();
  d.setFrozenRows(0);

  const countOf = s => 'COUNTIFS(' + R(H.name) + ',"<>",' + R(H.status) + ',"' + s + '")';
  const cnt = s => '=' + countOf(s);

  d.getRange('A1').setValue('🔔 ' + SHEET_NAME + ' 종합소득세 현황판')
    .setFontSize(15).setFontWeight('bold');

  // 단계별 건수
  d.getRange('A3:C3').setValues([['진행 단계', '건수', '설명']]);
  d.getRange('A4:C10').setValues([
    ['① 전화 필요', '', '접수됐지만 아직 아무도 연락하지 않은 건'],
    ['② 신고 여부 확인', '', '통화는 했고, 신고를 맡길지 결정 대기 (연락완료)'],
    ['③ 신고 진행 중', '', '신고를 맡기기로 한 건 (수임)'],
    ['신고완료', '', ''],
    ['미수임', '', '상담만 하고 신고는 하지 않은 건'],
    ['전체 접수', '', ''],
    ['수임률', '', '(수임 + 신고완료) ÷ (수임 + 신고완료 + 미수임)'],
  ]);
  d.getRange('B4').setFormula('=' + countOf('') + '+' + countOf('접수'));
  d.getRange('B5').setFormula(cnt('연락완료'));
  d.getRange('B6').setFormula(cnt('수임'));
  d.getRange('B7').setFormula(cnt('신고완료'));
  d.getRange('B8').setFormula(cnt('미수임'));
  d.getRange('B9').setFormula('=COUNTA(' + R(H.name) + ')');
  d.getRange('B10').setFormula('=IFERROR(TEXT((B6+B7)/(B6+B7+B8),"0%"),"-")');

  // 금액
  d.getRange('E3:F3').setValues([['금액', '']]);
  d.getRange('E4').setValue('💰 받은 금액');
  d.getRange('F4').setFormula('=TEXT(SUMIF(' + R(H.payment) + ',"입금완료",' + R(H.fee) + '),"#,##0") & "원"');
  d.getRange('E5').setValue('⏳ 받아야 할 금액');
  d.getRange('F5').setFormula('=TEXT(SUMIF(' + R(H.payment) + ',"미입금",' + R(H.fee) + '),"#,##0") & "원"');

  // 미수임 사유 통계
  d.getRange('E7').setFormula(
    '=IFERROR(QUERY(' + Q + '!A1:' + lastLetter + ',"select ' + L(H.reason) + ', count(' + L(H.name) + ') ' +
    "where " + L(H.status) + " = '미수임' group by " + L(H.reason) + ' ' +
    "label " + L(H.reason) + " '미수임 사유', count(" + L(H.name) + ") '건수'\",1),\"미수임 건이 없어요\")");

  // 처리할 건 목록
  d.getRange('A16').setValue('📋 지금 처리할 건').setFontSize(13).setFontWeight('bold');
  const listHeaders = ['할 일', '접수일시', '이름', '연락처', '유입경로', '통화 담당',
    '통화일시', '진행상태', '입금여부', '수수료', '문의사항'];
  d.getRange(17, 1, 1, listHeaders.length).setValues([listHeaders]);
  d.getRange('A18').setFormula(
    '=LET(n,' + R(H.name) + ',st,' + R(H.status) + ',pay,' + R(H.payment) + ',' +
    'todo,MAP(st,pay,LAMBDA(s,p,IFS(OR(s="",s="접수"),"① 전화 필요",s="연락완료","② 신고 여부 확인",' +
    's="수임","③ 신고 진행 중",s="미수임","",p="미입금","④ 입금 확인",TRUE,""))),' +
    'out,HSTACK(todo,' + R(H.timestamp) + ',n,' + R(H.phone) + ',' + R(H.source) + ',' +
    R(H.caller) + ',' + R(H.calledAt) + ',st,pay,' + R(H.fee) + ',' + R(H.memo) + ',ROW(n)),' +
    'IFERROR(CHOOSECOLS(SORT(FILTER(out,n<>"",todo<>""),1,TRUE,12,TRUE),SEQUENCE(1,11)),"처리할 건이 없어요 🎉"))');

  // 서식
  const headStyle = r => r.setFontWeight('bold').setBackground('#4a9068').setFontColor('#ffffff');
  headStyle(d.getRange('A3:C3'));
  headStyle(d.getRange('E3:F3'));
  headStyle(d.getRange(17, 1, 1, listHeaders.length));
  d.getRange('A4:A6').setFontWeight('bold');
  d.getRange('B4:B10').setHorizontalAlignment('center');
  d.getRange('F4:F5').setHorizontalAlignment('right').setFontWeight('bold');
  d.setColumnWidth(1, 130);
  d.setColumnWidths(2, 1, 110);
  d.setColumnWidth(3, 320);
  d.setColumnWidth(5, 130);
  d.setColumnWidth(6, 130);
  d.setColumnWidth(11, 260);

  const list = d.getRange('A18:K1000');
  d.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$A18="① 전화 필요"')
      .setBackground('#fde2e1').setFontColor('#a12a1f').setRanges([list]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$A18="② 신고 여부 확인"')
      .setBackground('#fff4d6').setRanges([list]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$A18="④ 입금 확인"')
      .setBackground('#e3ecfb').setRanges([list]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$B$4>0')
      .setBackground('#fde2e1').setFontColor('#a12a1f').setBold(true)
      .setRanges([d.getRange('A4:B4')]).build(),
  ]);

  Logger.log('현황판 세팅 완료');
}

// =====================================================
// 공통
// =====================================================
function getHeaders(sheet) {
  return sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map(h => String(h).trim());
}

// header 열이 없으면 after 열 바로 오른쪽에 추가 (제목 서식은 after 열에서 복사)
function ensureColumnAfter(sheet, header, after) {
  const headers = getHeaders(sheet);
  if (headers.indexOf(header) >= 0) return;
  const a = headers.indexOf(after);
  if (a < 0) throw new Error("'" + after + "' 열이 없어 '" + header + "' 열을 추가할 수 없습니다.");
  sheet.insertColumnAfter(a + 1);
  const newCol = a + 2;
  sheet.getRange(1, a + 1).copyFormatToRange(sheet, newCol, newCol, 1, 1);
  sheet.getRange(1, newCol).setValue(header);
  // 왼쪽 열에서 따라온 체크박스·드롭다운·값 서식 제거
  const body = sheet.getRange(2, newCol, sheet.getMaxRows() - 1, 1);
  body.clearDataValidations();
  body.clearContent();
  body.setNumberFormat('General');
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

// 디버깅용 — 스프레드시트 연결 확인
function debugSheet() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  Logger.log('스프레드시트 이름: ' + ss.getName());
  Logger.log('모든 시트 목록: ' + ss.getSheets().map(s => s.getName()).join(', '));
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
