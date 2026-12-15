/**
 * Supabase 클라이언트 및 연결 상태 확인 유틸리티 (utils/supabaseClient.js)
 * ============================================================================
 * - .env에 SUPABASE_URL과 SUPABASE_ANON_KEY가 실제 값으로 설정되어 있는지 검사합니다.
 * - 설정되어 있으면 Supabase 클라이언트를 생성해 반환하고,
 *   아직 설정되지 않았으면 null을 반환하여 로컬 CSV 폴백 모드로 안전하게 동작하게 합니다.
 */

import { createClient } from '@supabase/supabase-js';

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
