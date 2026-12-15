/**
 * Supabase 초기 데이터 적재(Seed) 스크립트 (scripts/seed_supabase.js)
 * =====================================================================
 * 1) 가설검증_상권별_도서문구_통합데이터.csv (1,540건)를 읽어 bookstore_books에 적재
 * 2) 사내 테스트 직원 계정 3명(김서연 MD, 박민준 북마스터, 이지훈 점장)을
 *    비밀번호 해시(bcrypt) + 이메일 암호화(AES-256-GCM) 후 employees에 적재
 *
 * 실행 방법:
 *   - 사전 테스트(DB 연결 없이 파싱·암호화만 확인): node scripts/seed_supabase.js --dry-run
 *   - 실제 Supabase 적재: node scripts/seed_supabase.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { parse } from 'csv-parse/sync';
import { createClient } from '@supabase/supabase-js';
import { hashPassword, encryptSensitiveText } from '../utils/crypto.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const isDryRun = process.argv.includes('--dry-run');

/**
 * CSV 파일을 UTF-8-SIG 또는 CP949로 안전하게 읽어 레코드 배열로 반환합니다.
 */
function loadIntegratedCsv(csvPath) {
  const rawBuffer = fs.readFileSync(csvPath);
  let csvText = rawBuffer.toString('utf8');

  // 한글 헤더('상권유형')가 보이지 않으면 CP949(EUC-KR)로 디코딩 시도
  if (!csvText.includes('상권유형')) {
    const decoder = new TextDecoder('euc-kr');
    csvText = decoder.decode(rawBuffer);
  }

  const records = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    trim: true,
  });

  return records.map((row) => ({
    district_type: row['상권유형'],
    branch_name: row['지점명'],
    data_source: row['데이터구분(실제공공/보완가데이터)'],
    is_core_book: row['가설핵심도서_여부'],
    hypothesis_category: row['가설_세부카테고리'],
    title: row['서명'],
    author: row['저자'] || '',
    publisher: row['출판사'] || '',
    publish_year: row['출판년도'] || '',
    isbn: row['ISBN'] || '',
    isbn_add_code: String(row['ISBN부가기호'] || '').padStart(5, '0'),
    reader_target: row['독자대상'] || '',
    kdc: row['KDC'] || '',
    subject_major: row['주제_대분류'] || '',
    library_loans: parseInt(row['도서관_대출건수'] || '0', 10),
    monthly_book_sales: parseInt(row['월간_도서판매량'] || '0', 10),
    stationery_category: row['동반구매_문구카테고리'] || '',
    stationery_attach_rate: parseFloat(row['문구_동반구매율'] || '0'),
    monthly_stationery_sales: parseInt(row['월간_문구판매량'] || '0', 10),
  }));
}

/**
 * 사내 테스트 계정 목록 생성 (민감정보는 반드시 암호화/해시 처리)
 */
async function buildEncryptedSampleEmployees() {
  const rawUsers = [
    {
      employee_no: 'KB202001',
      name: '김서연',
      department: '영업관리·도서 MD 파트',
      role: 'md',
      branch_name: '강남/광화문오피스점',
      district_type: '회사상권',
      plainPassword: 'kyobo_md_2026!',
      email: 'seoyeon.kim@kyobobook.internal',
      phone: '010-1234-5678',
    },
    {
      employee_no: 'KB202305',
      name: '박민준',
      department: '오프라인 영업점 북마스터 파트',
      role: 'bookmaster',
      branch_name: '신촌/안암대학가점',
      district_type: '대학가상권',
      plainPassword: 'kyobo_bm_2026!',
      email: 'minjun.park@kyobobook.internal',
      phone: '010-2345-6789',
    },
    {
      employee_no: 'KB201502',
      name: '이지훈',
      department: '영업본부 점포운영팀',
      role: 'manager',
      branch_name: '대치/목동학군점',
      district_type: '학군지역',
      plainPassword: 'kyobo_mgr_2026!',
      email: 'jihoon.lee@kyobobook.internal',
      phone: '010-3456-7890',
    },
  ];

  const encryptedUsers = [];
  for (const user of rawUsers) {
    encryptedUsers.push({
      employee_no: user.employee_no,
      name: user.name,
      department: user.department,
      role: user.role,
      branch_name: user.branch_name,
      district_type: user.district_type,
      password_hash: await hashPassword(user.plainPassword),
      email_encrypted: encryptSensitiveText(user.email),
      phone_encrypted: encryptSensitiveText(user.phone),
      is_active: true,
    });
  }
  return encryptedUsers;
}

async function main() {
  const csvPath = path.join(ROOT_DIR, '가설검증_상권별_도서문구_통합데이터.csv');
  if (!fs.existsSync(csvPath)) {
    throw new Error(`통합 CSV 파일을 찾을 수 없습니다: ${csvPath}`);
  }

  console.log('[1/3] 통합 CSV 파일 읽기 및 스키마 변환 중...');
  const bookRows = loadIntegratedCsv(csvPath);
  console.log(` -> 도서·문구 데이터 ${bookRows.length.toLocaleString()}건 파싱 완료`);

  console.log('[2/3] 사내 직원 계정 암호화(bcrypt + AES-256-GCM) 처리 중...');
  const employeeRows = await buildEncryptedSampleEmployees();
  console.log(` -> 직원 계정 ${employeeRows.length}건 암호화 완료`);

  if (isDryRun) {
    console.log('\n[DRY-RUN 모드] DB 전송 없이 파싱 및 암호화 검증만 수행했습니다.');
    console.log('샘플 직원 암호화 결과:', {
      employee_no: employeeRows[0].employee_no,
      role: employeeRows[0].role,
      password_hash_prefix: employeeRows[0].password_hash.slice(0, 15) + '...',
      email_encrypted_sample: employeeRows[0].email_encrypted.slice(0, 25) + '...',
    });
    console.log('샘플 도서 1건:', {
      district_type: bookRows[0].district_type,
      title: bookRows[0].title,
      monthly_book_sales: bookRows[0].monthly_book_sales,
    });
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (
    !supabaseUrl ||
    supabaseUrl === 'your_supabase_project_url_here' ||
    !supabaseKey ||
    supabaseKey === 'your_supabase_anon_key_here'
  ) {
    console.error('\n[안내] .env 파일에 실제 SUPABASE_URL과 SUPABASE_ANON_KEY를 입력한 뒤 다시 실행해 주세요.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  console.log('[3/3] Supabase 테이블 적재 시작...');
  const { error: empError } = await supabase
    .from('employees')
    .upsert(employeeRows, { onConflict: 'employee_no' });
  if (empError) throw empError;
  console.log(' -> employees 테이블 적재 완료');

  // 대량 INSERT 안정성을 위해 300건씩 분할 적재
  const BATCH_SIZE = 300;
  for (let i = 0; i < bookRows.length; i += BATCH_SIZE) {
    const batch = bookRows.slice(i, i + BATCH_SIZE);
    const { error: bookError } = await supabase.from('bookstore_books').insert(batch);
    if (bookError) throw bookError;
    console.log(` -> bookstore_books 적재 진행: ${Math.min(i + BATCH_SIZE, bookRows.length)} / ${bookRows.length}`);
  }

  console.log('\n[완료] 모든 Supabase 초기 데이터 적재가 성공적으로 끝났습니다!');
}

main().catch((err) => {
  console.error('[오류 발생]', err.message);
  process.exit(1);
});
