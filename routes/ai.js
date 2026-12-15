/**
 * Gemini AI 사내 응대 및 매대 큐레이션 라우터 (routes/ai.js)
 * ============================================================================
 * - POST /api/ai/bookmaster-search : 북마스터 다중 단서 역추적 AI 응대 (전체 직원)
 * - POST /api/ai/md-report         : [MD·점장 전용] 상권별 발주·매대 기획 리포트 생성
 * - GET  /api/ai/logs              : 최근 AI 응대 및 큐레이션 이력 조회
 */

import express from 'express';
import { getSupabaseClient } from '../utils/supabaseClient.js';
import { getFallbackBooks } from '../utils/csvFallback.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  runBookmasterSearch,
  generateMdCurationReport,
} from '../services/geminiService.js';

const router = express.Router();

const VALID_DISTRICTS = ['전체', '회사상권', '학군지역', '대학가상권'];

// Supabase 미연결 시 이력을 임시 보관하는 메모리 로그 (최대 50건)
const memoryLogs = [];

/**
 * 상권 파라미터를 공백 제거 후 화이트리스트로 검증합니다. (예: "회사 상권" -> "회사상권")
 */
function validateDistrict(rawDistrict) {
  if (!rawDistrict) return '전체';
  const normalized = String(rawDistrict).replace(/\s+/g, '').trim();
  return VALID_DISTRICTS.includes(normalized) ? normalized : null;
}

/**
 * 도서 데이터를 Supabase 또는 로컬 CSV에서 로드합니다.
 */
async function loadBooksForAi(district = '전체') {
  const supabase = getSupabaseClient();
  if (supabase) {
    let query = supabase
      .from('bookstore_books')
      .select(
        'id, district_type, branch_name, is_core_book, hypothesis_category, title, author, publisher, kdc, subject_major, reader_target, monthly_book_sales, stationery_category, stationery_attach_rate, monthly_stationery_sales'
      )
      .range(0, 2999);

    if (district && district !== '전체') {
      query = query.eq('district_type', district);
    }

    const { data, error } = await query;
    if (!error && Array.isArray(data) && data.length > 0) {
      return data;
    }
  }

  const allBooks = getFallbackBooks();
  return district && district !== '전체'
    ? allBooks.filter((b) => b.district_type === district)
    : allBooks;
}

/**
 * AI 실행 이력을 Supabase curation_logs 또는 메모리에 저장합니다.
 */
async function saveCurationLog({
  employeeNo,
  districtType,
  actionType,
  queryText,
  aiResponse,
}) {
  const safeDistrict =
    districtType === '전체' ? '회사상권' : districtType; // DB CHECK 제약 대응
  const summaryResponse = String(aiResponse || '').slice(0, 1500);

  const supabase = getSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('curation_logs').insert({
      employee_no: employeeNo,
      district_type: safeDistrict,
      action_type: actionType,
      query_text: queryText,
      ai_response: summaryResponse,
    });
    if (error) {
      console.warn('[AI Log] Supabase 로그 저장 실패:', error.message);
    }
  }

  memoryLogs.unshift({
    id: memoryLogs.length + 1,
    employee_no: employeeNo,
    district_type: districtType,
    action_type: actionType,
    query_text: queryText,
    ai_response: summaryResponse,
    created_at: new Date().toISOString(),
  });
  if (memoryLogs.length > 50) memoryLogs.pop();
}

/**
 * POST /api/ai/bookmaster-search
 * 고객의 모호한 묘사(표지 색상, 분위기, 키워드 등)를 받아 도서·서가·연계 문구를 추천합니다.
 */
router.post('/bookmaster-search', requireAuth, async (req, res) => {
  try {
    const rawQuery = req.body?.query || '';
    const query = String(rawQuery).trim();
    const district = validateDistrict(req.body?.district);

    if (!district) {
      return res.status(400).json({
        success: false,
        message: '유효하지 않은 상권 유형입니다.',
      });
    }

    if (query.length < 2 || query.length > 300) {
      return res.status(400).json({
        success: false,
        message: '고객 문의 단서는 2자 이상 300자 이하로 입력해 주세요.',
      });
    }

    const books = await loadBooksForAi(district);
    const result = await runBookmasterSearch({ query, district, books });

    await saveCurationLog({
      employeeNo: req.user.employeeNo,
      districtType: district,
      actionType: 'bookmaster_search',
      queryText: query,
      aiResponse: result.answer,
    });

    return res.json({
      success: true,
      district,
      query,
      ...result,
    });
  } catch (err) {
    console.error('[AI] /bookmaster-search 오류:', err.message);
    return res.status(500).json({
      success: false,
      message: '북마스터 AI 응대 생성 중 오류가 발생했습니다.',
    });
  }
});

/**
 * POST /api/ai/md-report
 * [RBAC 제한] 매장 MD(md) 및 점장(manager, admin) 전용 상권별 발주·매대 기획 리포트 API
 */
router.post(
  '/md-report',
  requireAuth,
  requireRole('md', 'manager', 'admin'),
  async (req, res) => {
    try {
      const district = validateDistrict(req.body?.district || '회사상권');
      if (!district) {
        return res.status(400).json({
          success: false,
          message: '유효하지 않은 상권 유형입니다.',
        });
      }

      const focusTopic = req.body?.focusTopic
        ? String(req.body.focusTopic).trim().slice(0, 200)
        : '';
      const branchName = req.body?.branchName
        ? String(req.body.branchName).trim().slice(0, 60)
        : '';
      const ageGroup = req.body?.ageGroup
        ? String(req.body.ageGroup).trim().slice(0, 60)
        : '';
      const peakTime = req.body?.peakTime
        ? String(req.body.peakTime).trim().slice(0, 80)
        : '';

      const books = await loadBooksForAi(district);
      const totalBooks = books.length;
      const coreBooks = books.filter((b) => b.is_core_book === 'Y');
      const totalBookSales = books.reduce(
        (sum, b) => sum + (Number(b.monthly_book_sales) || 0),
        0
      );
      const coreBookSales = coreBooks.reduce(
        (sum, b) => sum + (Number(b.monthly_book_sales) || 0),
        0
      );
      const sumAttach = books.reduce(
        (sum, b) => sum + (Number(b.stationery_attach_rate) || 0),
        0
      );

      const kpi = {
        totalBooks,
        coreBookRatioPct:
          totalBooks > 0
            ? Number(((coreBooks.length / totalBooks) * 100).toFixed(1))
            : 0,
        coreSalesSharePct:
          totalBookSales > 0
            ? Number(((coreBookSales / totalBookSales) * 100).toFixed(1))
            : 0,
        avgStationeryAttachRate:
          totalBooks > 0 ? Number((sumAttach / totalBooks).toFixed(1)) : 0,
      };

      const topBooks = [...books].sort((a, b) => {
        if (a.is_core_book !== b.is_core_book) {
          return a.is_core_book === 'Y' ? -1 : 1;
        }
        return (b.monthly_book_sales || 0) - (a.monthly_book_sales || 0);
      });

      const result = await generateMdCurationReport({
        district,
        kpi,
        topBooks,
        focusTopic,
        branchName,
        ageGroup,
        peakTime,
      });

      await saveCurationLog({
        employeeNo: req.user.employeeNo,
        districtType: district,
        actionType: 'md_curation_report',
        queryText: [branchName, ageGroup, peakTime, focusTopic]
          .filter(Boolean)
          .join(' | ') || `${district} 상권 발주·매대 기획 리포트`,
        aiResponse: result.answer || result.report,
      });

      return res.json({
        success: true,
        district,
        kpi,
        ...result,
      });
    } catch (err) {
      console.error('[AI] /md-report 오류:', err.message);
      return res.status(500).json({
        success: false,
        message: 'MD 매대 기획 리포트 생성 중 오류가 발생했습니다.',
      });
    }
  }
);

/**
 * GET /api/ai/logs
 * 최근 AI 응대 및 리포트 생성 이력을 조회합니다.
 */
router.get('/logs', requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('curation_logs')
        .select('id, employee_no, district_type, action_type, query_text, ai_response, created_at')
        .order('created_at', { ascending: false })
        .limit(20);

      if (!error && Array.isArray(data)) {
        return res.json({
          success: true,
          source: 'supabase',
          logs: data,
        });
      }
    }

    return res.json({
      success: true,
      source: 'memory',
      logs: memoryLogs.slice(0, 20),
    });
  } catch (err) {
    console.error('[AI] /logs 오류:', err.message);
    return res.status(500).json({
      success: false,
      message: '이력 조회 중 오류가 발생했습니다.',
    });
  }
});

export default router;
