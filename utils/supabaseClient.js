/**
 * Supabase 클라이언트 및 연결 상태 확인 유틸리티 (utils/supabaseClient.js)
 * ============================================================================
 * - .env에 SUPABASE_URL과 SUPABASE_ANON_KEY가 실제 값으로 설정되어 있는지 검사합니다.
 * - 설정되어 있으면 Supabase 클라이언트를 생성해 반환하고,
 *   아직 설정되지 않았으면 null을 반환하여 로컬 CSV 폴백 모드로 안전하게 동작하게 합니다.
 */

import { createClient } from '@supabase/supabase-js';
import { getFallbackBooks } from './csvFallback.js';

let cachedClient = null;

/**
 * .env에 Supabase 접속 정보가 유효하게 설정되었는지 확인합니다.
 * @returns {boolean} 설정 완료 여부
 */
export function isSupabaseConfigured() {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_ANON_KEY || '';

  return (
    Boolean(url) &&
    url !== 'your_supabase_project_url_here' &&
    url.startsWith('http') &&
    Boolean(key) &&
    key !== 'your_supabase_anon_key_here'
  );
}

/**
 * Supabase 클라이언트 인스턴스를 반환합니다. (설정되지 않은 경우 null 반환)
 * @returns {import('@supabase/supabase-js').SupabaseClient | null}
 */
export function getSupabaseClient() {
  if (!isSupabaseConfigured()) {
    return null;
  }

  if (!cachedClient) {
    cachedClient = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_ANON_KEY
    );
  }

  return cachedClient;
}

/**
 * Supabase의 기본 1,000행 조회 제한을 우회하기 위해 페이지네이션으로 전체 도서 데이터를 조회합니다.
 * 미연결 시 로컬 CSV 폴백 데이터를 반환합니다.
 * @param {string} district 상권 필터 ('전체' | '회사상권' | '학군지역' | '대학가상권')
 * @returns {Promise<{ dataMode: string, books: Array<Object> }>}
 */
export async function fetchAllBooks(district = '전체') {
  const supabase = getSupabaseClient();

  if (supabase) {
    const PAGE_SIZE = 1000;
    const allRows = [];
    let from = 0;

    while (true) {
      let query = supabase
        .from('bookstore_books')
        .select(
          'id, district_type, branch_name, data_source, is_core_book, hypothesis_category, title, author, publisher, publish_year, isbn, isbn_add_code, reader_target, kdc, subject_major, library_loans, monthly_book_sales, stationery_category, stationery_attach_rate, monthly_stationery_sales'
        )
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (district && district !== '전체') {
        query = query.eq('district_type', district);
      }

      const { data, error } = await query;
      if (error) {
        console.error('[BookLoader] Supabase 조회 오류, CSV 폴백 전환:', error.message);
        allRows.length = 0;
        break;
      }

      if (!Array.isArray(data) || data.length === 0) {
        break;
      }

      allRows.push(...data);
      if (data.length < PAGE_SIZE) {
        break; // 마지막 페이지 도달
      }
      from += PAGE_SIZE;
    }

    if (allRows.length > 0) {
      return { dataMode: 'supabase', books: allRows };
    }
  }

  const fallbackAll = getFallbackBooks();
  const filtered =
    district && district !== '전체'
      ? fallbackAll.filter((b) => b.district_type === district)
      : fallbackAll;

  return { dataMode: 'csv-fallback', books: filtered };
}
