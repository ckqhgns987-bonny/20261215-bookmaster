/**
 * 상권별 도서·문구 큐레이션 대시보드 데이터 조회 라우터 (routes/dashboard.js)
 * ============================================================================
 * - GET /api/dashboard/summary         : 상권별 핵심도서 비중, 문구 동반구매율, 카테고리별 집계
 * - GET /api/dashboard/recommendations : 상권별 발주 추천 TOP 도서 및 연계 문구 목록
 * - GET /api/dashboard/books           : 도서·문구 키워드 검색
 * - GET /api/dashboard/order-plan      : [MD·점장 전용] 직무 권한(RBAC) 기반 발주·매대 배분 요약
 *
 * ※ Supabase가 설정되어 있으면 DB에서 조회하고,
 *    미연결 상태일 때는 로컬 CSV 폴백 모드로 안전하게 데이터를 제공합니다.
 */

import express from 'express';
import { getSupabaseClient } from '../utils/supabaseClient.js';
import { getFallbackBooks } from '../utils/csvFallback.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';

const router = express.Router();

// 허용된 상권 화이트리스트 (SQL/파라미터 인젝션 방지)
const VALID_DISTRICTS = ['전체', '회사상권', '학군지역', '대학가상권'];
const DISTRICT_LIST = ['회사상권', '학군지역', '대학가상권'];

/**
 * 상권 파라미터를 화이트리스트로 검증합니다.
 */
function validateDistrict(rawDistrict) {
  if (!rawDistrict) return '전체';
  const trimmed = String(rawDistrict).trim();
  return VALID_DISTRICTS.includes(trimmed) ? trimmed : null;
}

/**
 * limit 파라미터를 안전한 정수 범위(1 ~ max)로 변환합니다.
 */
function parseSafeLimit(rawLimit, defaultValue = 10, max = 100) {
  const num = parseInt(rawLimit, 10);
  if (Number.isNaN(num) || num < 1) return defaultValue;
  return Math.min(num, max);
}

/**
 * Supabase 또는 로컬 CSV에서 도서·문구 데이터를 불러옵니다.
 * @param {string} district 상권 필터 ('전체' | '회사상권' | '학군지역' | '대학가상권')
 * @returns {Promise<{ dataMode: string, books: Array<Object> }>}
 */
async function loadBooksByDistrict(district = '전체') {
  const supabase = getSupabaseClient();

  if (supabase) {
    let query = supabase
      .from('bookstore_books')
      .select(
        'id, district_type, branch_name, data_source, is_core_book, hypothesis_category, title, author, publisher, publish_year, isbn, isbn_add_code, reader_target, kdc, subject_major, library_loans, monthly_book_sales, stationery_category, stationery_attach_rate, monthly_stationery_sales'
      )
      .range(0, 2999); // 1,540건 전체 조회를 위해 충분한 범위 지정

    if (district && district !== '전체') {
      query = query.eq('district_type', district);
    }

    const { data, error } = await query;
    if (error) {
      console.error('[Dashboard] Supabase 조회 오류, CSV 폴백 전환:', error.message);
    } else if (Array.isArray(data) && data.length > 0) {
      return { dataMode: 'supabase', books: data };
    }
  }

  // Supabase 미연결 또는 데이터 비어있을 시 로컬 CSV 폴백
  const allBooks = getFallbackBooks();
  const filtered =
    district && district !== '전체'
      ? allBooks.filter((b) => b.district_type === district)
      : allBooks;

  return { dataMode: 'csv-fallback', books: filtered };
}

/**
 * 도서 배열로부터 핵심 KPI 지표를 계산합니다.
 */
function calculateMetrics(books) {
  const totalBooks = books.length;
  if (totalBooks === 0) {
    return {
      totalBooks: 0,
      coreBookCount: 0,
      coreBookRatioPct: 0,
      totalBookSales: 0,
      coreBookSales: 0,
      coreSalesSharePct: 0,
      avgStationeryAttachRate: 0,
      coreAvgStationeryAttachRate: 0,
      totalStationerySales: 0,
    };
  }

  let coreBookCount = 0;
  let totalBookSales = 0;
  let coreBookSales = 0;
  let sumAttachRate = 0;
  let sumCoreAttachRate = 0;
  let totalStationerySales = 0;

  for (const book of books) {
    const sales = Number(book.monthly_book_sales) || 0;
    const attachRate = Number(book.stationery_attach_rate) || 0;
    const statSales = Number(book.monthly_stationery_sales) || 0;

    totalBookSales += sales;
    sumAttachRate += attachRate;
    totalStationerySales += statSales;

    if (book.is_core_book === 'Y') {
      coreBookCount += 1;
      coreBookSales += sales;
      sumCoreAttachRate += attachRate;
    }
  }

  return {
    totalBooks,
    coreBookCount,
    coreBookRatioPct: Number(((coreBookCount / totalBooks) * 100).toFixed(1)),
    totalBookSales,
    coreBookSales,
    coreSalesSharePct:
      totalBookSales > 0
        ? Number(((coreBookSales / totalBookSales) * 100).toFixed(1))
        : 0,
    avgStationeryAttachRate: Number((sumAttachRate / totalBooks).toFixed(1)),
    coreAvgStationeryAttachRate:
      coreBookCount > 0
        ? Number((sumCoreAttachRate / coreBookCount).toFixed(1))
        : 0,
    totalStationerySales,
  };
}

/**
 * GET /api/dashboard/summary
 * 상권별 핵심도서 비중, 문구 동반구매율, 세부카테고리별 집계를 반환합니다.
 */
router.get('/summary', requireAuth, async (req, res) => {
  try {
    const district = validateDistrict(req.query.district);
    if (!district) {
      return res.status(400).json({
        success: false,
        message: '유효하지 않은 상권 유형입니다. (전체, 회사상권, 학군지역, 대학가상권 중 선택)',
      });
    }

    // 상권 간 비교 차트를 위해 전체 데이터를 한 번 로드한 뒤 필터링합니다.
    const { dataMode, books: allBooks } = await loadBooksByDistrict('전체');
    const targetBooks =
      district === '전체'
        ? allBooks
        : allBooks.filter((b) => b.district_type === district);

    const kpi = calculateMetrics(targetBooks);

    // 3개 상권별 비교 데이터 생성
    const districtComparison = DISTRICT_LIST.map((dist) => {
      const distBooks = allBooks.filter((b) => b.district_type === dist);
      return {
        districtType: dist,
        branchName: distBooks[0]?.branch_name || '',
        ...calculateMetrics(distBooks),
      };
    });

    // 가설_세부카테고리별 집계
    const categoryMap = new Map();
    for (const book of targetBooks) {
      const cat = book.hypothesis_category || '기타';
      if (!categoryMap.has(cat)) {
        categoryMap.set(cat, {
          category: cat,
          bookCount: 0,
          coreCount: 0,
          totalBookSales: 0,
          sumAttachRate: 0,
          totalStationerySales: 0,
        });
      }
      const entry = categoryMap.get(cat);
      entry.bookCount += 1;
      if (book.is_core_book === 'Y') entry.coreCount += 1;
      entry.totalBookSales += Number(book.monthly_book_sales) || 0;
      entry.sumAttachRate += Number(book.stationery_attach_rate) || 0;
      entry.totalStationerySales += Number(book.monthly_stationery_sales) || 0;
    }

    const categoryBreakdown = Array.from(categoryMap.values())
      .map((entry) => ({
        category: entry.category,
        bookCount: entry.bookCount,
        coreCount: entry.coreCount,
        totalBookSales: entry.totalBookSales,
        avgStationeryAttachRate: Number(
          (entry.sumAttachRate / entry.bookCount).toFixed(1)
        ),
        totalStationerySales: entry.totalStationerySales,
      }))
      .sort((a, b) => b.totalBookSales - a.totalBookSales);

    return res.json({
      success: true,
      dataMode,
      selectedDistrict: district,
      kpi,
      districtComparison,
      categoryBreakdown,
    });
  } catch (err) {
    console.error('[Dashboard] /summary 오류:', err.message);
    return res.status(500).json({
      success: false,
      message: '대시보드 요약 데이터를 불러오는 중 오류가 발생했습니다.',
    });
  }
});

/**
 * GET /api/dashboard/recommendations
 * 상권별 발주 추천 TOP 도서 및 연계 핫트랙스 문구 목록을 반환합니다.
 */
router.get('/recommendations', requireAuth, async (req, res) => {
  try {
    const district = validateDistrict(req.query.district);
    if (!district) {
      return res.status(400).json({
        success: false,
        message: '유효하지 않은 상권 유형입니다.',
      });
    }

    const categoryFilter = req.query.category
      ? String(req.query.category).trim()
      : '';
    const limit = parseSafeLimit(req.query.limit, 10, 50);

    const { dataMode, books } = await loadBooksByDistrict(district);

    let filtered = books;
    if (categoryFilter) {
      filtered = filtered.filter(
        (b) => b.hypothesis_category === categoryFilter
      );
    }

    // 핵심도서('Y') 우선 → 월간 도서판매량 높은 순 → 문구 동반구매율 높은 순으로 정렬
    const sorted = [...filtered].sort((a, b) => {
      if (a.is_core_book !== b.is_core_book) {
        return a.is_core_book === 'Y' ? -1 : 1;
      }
      if (b.monthly_book_sales !== a.monthly_book_sales) {
        return b.monthly_book_sales - a.monthly_book_sales;
      }
      return b.stationery_attach_rate - a.stationery_attach_rate;
    });

    const recommendations = sorted.slice(0, limit).map((book, idx) => ({
      rank: idx + 1,
      id: book.id,
      districtType: book.district_type,
      branchName: book.branch_name,
      isCoreBook: book.is_core_book === 'Y',
      hypothesisCategory: book.hypothesis_category,
      title: book.title,
      author: book.author,
      publisher: book.publisher,
      monthlyBookSales: book.monthly_book_sales,
      libraryLoans: book.library_loans,
      stationeryCategory: book.stationery_category,
      stationeryAttachRate: book.stationery_attach_rate,
      monthlyStationerySales: book.monthly_stationery_sales,
      displaySuggestion:
        book.stationery_attach_rate >= 20
          ? '도서+문구 묶음 전면 매대 추천'
          : '상권 핵심 평대 우선 진열',
    }));

    return res.json({
      success: true,
      dataMode,
      selectedDistrict: district,
      totalMatched: filtered.length,
      recommendations,
    });
  } catch (err) {
    console.error('[Dashboard] /recommendations 오류:', err.message);
    return res.status(500).json({
      success: false,
      message: '발주 추천 목록을 불러오는 중 오류가 발생했습니다.',
    });
  }
});

/**
 * GET /api/dashboard/books
 * 사내 도서·문구 통합 데이터 검색 API (서명, 저자, 출판사, 카테고리 키워드 검색)
 */
router.get('/books', requireAuth, async (req, res) => {
  try {
    const district = validateDistrict(req.query.district);
    if (!district) {
      return res.status(400).json({
        success: false,
        message: '유효하지 않은 상권 유형입니다.',
      });
    }

    const keyword = req.query.q ? String(req.query.q).trim().toLowerCase() : '';
    const isCoreFilter = req.query.isCore
      ? String(req.query.isCore).trim().toUpperCase()
      : '';
    const limit = parseSafeLimit(req.query.limit, 20, 100);

    const { dataMode, books } = await loadBooksByDistrict(district);

    let filtered = books;
    if (isCoreFilter === 'Y' || isCoreFilter === 'N') {
      filtered = filtered.filter((b) => b.is_core_book === isCoreFilter);
    }

    if (keyword) {
      filtered = filtered.filter((b) => {
        const targetText = [
          b.title,
          b.author,
          b.publisher,
          b.isbn,
          b.kdc,
          b.hypothesis_category,
          b.stationery_category,
        ]
          .join(' ')
          .toLowerCase();
        return targetText.includes(keyword);
      });
    }

    const sorted = [...filtered].sort(
      (a, b) => b.monthly_book_sales - a.monthly_book_sales
    );

    return res.json({
      success: true,
      dataMode,
      selectedDistrict: district,
      totalMatched: filtered.length,
      books: sorted.slice(0, limit),
    });
  } catch (err) {
    console.error('[Dashboard] /books 오류:', err.message);
    return res.status(500).json({
      success: false,
      message: '도서 검색 중 오류가 발생했습니다.',
    });
  }
});

/**
 * GET /api/dashboard/order-plan
 * [RBAC 제한] 매장 MD(md) 및 점장(manager, admin)만 접근 가능한 발주·매대 배분 요약 API
 */
router.get(
  '/order-plan',
  requireAuth,
  requireRole('md', 'manager', 'admin'),
  async (req, res) => {
    try {
      const district = validateDistrict(req.query.district);
      if (!district) {
        return res.status(400).json({
          success: false,
          message: '유효하지 않은 상권 유형입니다.',
        });
      }

      const { dataMode, books } = await loadBooksByDistrict(district);
      const coreBooks = books.filter((b) => b.is_core_book === 'Y');

      // 핵심도서 기준 권장 발주량(월간 판매량 * 1.15 안전재고 계수) 산출
      const topOrderItems = [...coreBooks]
        .sort((a, b) => b.monthly_book_sales - a.monthly_book_sales)
        .slice(0, 15)
        .map((book) => ({
          title: book.title,
          districtType: book.district_type,
          hypothesisCategory: book.hypothesis_category,
          monthlyBookSales: book.monthly_book_sales,
          recommendedOrderQty: Math.ceil(book.monthly_book_sales * 1.15),
          stationeryCategory: book.stationery_category,
          recommendedStationeryQty: Math.ceil(
            book.monthly_stationery_sales * 1.15
          ),
          stationeryAttachRate: book.stationery_attach_rate,
        }));

      return res.json({
        success: true,
        dataMode,
        requestedBy: {
          employeeNo: req.user.employeeNo,
          name: req.user.name,
          role: req.user.role,
        },
        selectedDistrict: district,
        coreBookTotal: coreBooks.length,
        topOrderItems,
      });
    } catch (err) {
      console.error('[Dashboard] /order-plan 오류:', err.message);
      return res.status(500).json({
        success: false,
        message: '발주 배분 계획 조회 중 오류가 발생했습니다.',
      });
    }
  }
);

export default router;
