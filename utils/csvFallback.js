/**
 * 로컬 CSV 및 데모 직원 폴백(Fallback) 로더 (utils/csvFallback.js)
 * ============================================================================
 * - Supabase가 아직 연결되지 않은 환경에서도 대시보드와 로그인 기능을
 *   테스트하고 시연할 수 있도록 로컬 CSV 데이터와 암호화된 데모 직원 정보를 제공합니다.
 * - 한 번 읽은 데이터는 메모리에 캐싱하여 응답 속도를 빠르게 유지합니다.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'csv-parse/sync';
import { hashPassword, encryptSensitiveText } from './crypto.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let cachedBooks = null;
let cachedDemoEmployees = null;

/**
 * 가설검증_상권별_도서문구_통합데이터.csv 파일을 읽어 객체 배열로 반환합니다.
 * @returns {Array<Object>} 도서·문구 통합 데이터 목록
 */
export function getFallbackBooks() {
  if (cachedBooks) {
    return cachedBooks;
  }

  const csvPath = path.join(ROOT_DIR, '가설검증_상권별_도서문구_통합데이터.csv');
  if (!fs.existsSync(csvPath)) {
    throw new Error(`통합 CSV 파일을 찾을 수 없습니다: ${csvPath}`);
  }

  const rawBuffer = fs.readFileSync(csvPath);
  let csvText = rawBuffer.toString('utf8');

  // UTF-8 디코딩 시 한글 헤더가 깨져 보이면 EUC-KR(CP949)로 다시 읽습니다.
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

  cachedBooks = records.map((row, index) => ({
    id: index + 1,
    district_type: row['상권유형'] || '',
    branch_name: row['지점명'] || '',
    data_source: row['데이터구분(실제공공/보완가데이터)'] || '',
    is_core_book: row['가설핵심도서_여부'] || 'N',
    hypothesis_category: row['가설_세부카테고리'] || '',
    title: row['서명'] || '',
    author: row['저자'] || '',
    publisher: row['출판사'] || '',
    publish_year: row['출판년도'] || '',
    isbn: row['ISBN'] || '',
    isbn_add_code: String(row['ISBN부가기호'] || '').padStart(5, '0'),
    reader_target: row['독자대상'] || '',
    kdc: row['KDC'] || '',
    subject_major: row['주제_대분류'] || '',
    library_loans: parseInt(row['도서관_대출건수'] || '0', 10) || 0,
    monthly_book_sales: parseInt(row['월간_도서판매량'] || '0', 10) || 0,
    stationery_category: row['동반구매_문구카테고리'] || '',
    stationery_attach_rate: parseFloat(row['문구_동반구매율'] || '0') || 0,
    monthly_stationery_sales: parseInt(row['월간_문구판매량'] || '0', 10) || 0,
  }));

  return cachedBooks;
}

/**
 * Supabase 미연결 시 사용할 사내 데모 직원 계정 목록을 반환합니다.
 * 비밀번호는 bcrypt 해시, 이메일과 연락처는 AES-256-GCM 암호화를 동일하게 적용합니다.
 * @returns {Promise<Array<Object>>} 암호화된 데모 직원 계정 목록
 */
export async function getFallbackEmployees() {
  if (cachedDemoEmployees) {
    return cachedDemoEmployees;
  }

  const rawUsers = [
    {
      id: 1,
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
      id: 2,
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
      id: 3,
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

  const built = [];
  for (const user of rawUsers) {
    built.push({
      id: user.id,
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

  cachedDemoEmployees = built;
  return cachedDemoEmployees;
}
