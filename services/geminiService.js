/**
 * Gemini API 기반 사내 AI 큐레이션·응대 서비스 (services/geminiService.js)
 * ============================================================================
 * - 공식 최신 SDK(@google/genai)의 interactions.create()를 사용합니다.
 * - 기능 1: 북마스터 다중 단서 역추적 응대 (모호한 고객 묘사 → 사내 도서·서가·문구 매칭)
 * - 기능 2: 매장 MD 상권별 발주·매대 기획 리포트 (점장 보고용 요약 및 묶음 매대 제안)
 * - ※ GEMINI_API_KEY가 미설정된 개발 환경에서는 사내 데이터 기반 규칙 폴백 응답을 반환합니다.
 */

import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

/**
 * .env에 유효한 GEMINI_API_KEY가 설정되어 있는지 확인합니다.
 */
export function isGeminiConfigured() {
  const key = process.env.GEMINI_API_KEY || '';
  return Boolean(key) && key !== 'your_google_gemini_api_key_here';
}

/**
 * GoogleGenAI 클라이언트를 생성합니다. (키가 없으면 null 반환)
 */
function getGenAIClient() {
  if (!isGeminiConfigured()) {
    return null;
  }
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

/**
 * interactions.create() 응답 객체에서 텍스트 결과를 안전하게 추출합니다.
 */
function extractTextFromInteraction(interaction) {
  if (!interaction) return '';

  if (typeof interaction.text === 'string' && interaction.text.trim()) {
    return interaction.text.trim();
  }

  if (Array.isArray(interaction.outputs)) {
    const texts = interaction.outputs
      .filter((out) => out && out.type === 'text' && typeof out.text === 'string')
      .map((out) => out.text.trim())
      .filter(Boolean);
    if (texts.length > 0) {
      return texts.join('\n\n');
    }
  }

  return '';
}

/**
 * 고객의 모호한 검색어에서 의미 있는 키워드 토큰을 추출하고 사내 도서 후보를 점수화합니다.
 */
function findCandidateBooks(query, books, maxCandidates = 12) {
  const cleaned = String(query || '')
    .replace(/[^\w\s가-힣]/g, ' ')
    .trim()
    .toLowerCase();

  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);

  // 도서별 매칭 점수 계산
  const scored = books.map((book) => {
    const searchable = [
      book.title,
      book.author,
      book.publisher,
      book.hypothesis_category,
      book.subject_major,
      book.reader_target,
      book.stationery_category,
    ]
      .join(' ')
      .toLowerCase();

    let score = 0;
    for (const token of tokens) {
      if (searchable.includes(token)) {
        score += 10;
      }
      if ((book.title || '').toLowerCase().includes(token)) {
        score += 15; // 서명 직접 매칭 가중치
      }
    }

    // 핵심도서 및 판매량 가산점
    if (book.is_core_book === 'Y') score += 3;
    score += Math.min(5, Math.floor((Number(book.monthly_book_sales) || 0) / 150));

    return { book, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.book.monthly_book_sales || 0) - (a.book.monthly_book_sales || 0);
  });

  return scored.slice(0, maxCandidates).map((item) => item.book);
}

/**
 * [기능 1] 북마스터 다중 단서 역추적 AI 응대
 * @param {Object} params
 * @param {string} params.query 고객의 모호한 묘사 또는 질문
 * @param {string} params.district 대상 상권 ('전체' | '회사상권' | '학군지역' | '대학가상권')
 * @param {Array<Object>} params.books 사내 DB에서 조회한 도서 목록
 */
export async function runBookmasterSearch({ query, district, books }) {
  const candidates = findCandidateBooks(query, books, 12);
  const top3 = candidates.slice(0, 3);

  const candidateContext = candidates
    .map(
      (b, i) =>
        `${i + 1}. 서명: "${b.title}" | 저자: ${b.author} | 출판사: ${b.publisher} | KDC: ${b.kdc || '미상'}(${b.subject_major}) | 분야: ${b.hypothesis_category} | 핵심도서: ${b.is_core_book} | 월판매: ${b.monthly_book_sales}권 | 연계문구: ${b.stationery_category}(동반구매율 ${b.stationery_attach_rate}%)`
    )
    .join('\n');

  const ai = getGenAIClient();
  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        system_instruction:
          '당신은 교보문고 오프라인 영업점의 베테랑 북마스터 AI입니다. ' +
          '고객의 모호한 단서를 바탕으로 반드시 제공된 [사내 도서 DB 후보] 목록 안에서만 도서를 찾아 안내하세요. ' +
          '응답은 매장 직원이 고객에게 바로 읽어줄 수 있도록 깔끔한 한국어 마크다운으로 작성하며, ' +
          '① 가장 유력한 추천 도서 1종 및 서가 위치(KDC 분류·주제 대분류 기준), ' +
          '② 대체 추천 도서 2종, ' +
          '③ 함께 추천할 핫트랙스 연계 문구 및 응대 멘트 한 줄을 반드시 포함하세요.',
        input:
          `[대상 상권]: ${district}\n` +
          `[고객 문의 단서]: "${query}"\n\n` +
          `[사내 도서 DB 후보 (${candidates.length}건)]:\n${candidateContext}`,
        generation_config: {
          temperature: 0.4,
          max_output_tokens: 900,
        },
      });

      const aiText = extractTextFromInteraction(interaction);
      if (aiText) {
        return {
          aiMode: 'gemini-api',
          model: DEFAULT_MODEL,
          answer: aiText,
          matchedBooks: top3,
        };
      }
    } catch (err) {
      console.warn('[GeminiService] 북마스터 API 호출 실패, 폴백 전환:', err.message);
    }
  }

  // API 키 미설정 또는 호출 실패 시 사내 데이터 기반 규칙 폴백 응답 생성
  const primary = top3[0];
  const alternatives = top3.slice(1);

  const fallbackAnswer = primary
    ? [
      `### 1. 가장 유력한 추천 도서`,
      `- **서명:** ${primary.title} (${primary.author || '저자 미상'} / ${primary.publisher || '출판사 미상'})`,
      `- **서가 안내:** **${primary.subject_major || '일반'}** 코너 (KDC 분류번호 \`${primary.kdc || '일반'}\`, 세부 분류: ${primary.hypothesis_category})`,
      `- **지점 판매 참고:** 월간 ${primary.monthly_book_sales}권 판매 ${primary.is_core_book === 'Y' ? '· 상권 핵심도서' : ''}`,
      ``,
      `### 2. 함께 보여드릴 대체 도서`,
      ...(alternatives.length > 0
        ? alternatives.map(
          (alt) =>
            `- **${alt.title}** (${alt.author || '저자 미상'}) — KDC \`${alt.kdc || '일반'}\` / ${alt.hypothesis_category}`
        )
        : ['- 동일 분야 서가 내 인기 도서를 함께 안내해 주세요.']),
      ``,
      `### 3. 핫트랙스 연계 문구 크로스셀링 멘트`,
      `- **추천 문구:** \`${primary.stationery_category || '일반 문구'}\` (동반구매율 **${primary.stationery_attach_rate}%**)`,
      `- **응대 멘트:** *"고객님, 찾으시는 책은 ${primary.subject_major} 서가에서 바로 확인 가능하며, 함께 많이 구매하시는 ${primary.stationery_category || '관련 문구'}도 옆 매대에 준비되어 있습니다."*`,
    ].join('\n')
    : '입력하신 단서와 일치하는 사내 도서 데이터를 찾지 못했습니다. 다른 키워드로 다시 검색해 주세요.';

  return {
    aiMode: 'rule-based-fallback',
    model: 'local-matcher',
    answer: fallbackAnswer,
    matchedBooks: top3,
  };
}

/**
 * [기능 2] 매장 MD 상권별 발주·매대 기획 AI 리포트 생성
 * @param {Object} params
 * @param {string} params.district 대상 상권
 * @param {Object} params.kpi 상권 요약 KPI
 * @param {Array<Object>} params.topBooks 상위 추천 도서 목록
 * @param {string} params.focusTopic MD가 입력한 추가 기획 주제 (선택)
 * @param {string} params.branchName 지점명 (선택)
 * @param {string} params.ageGroup 주요 방문 연령대 (선택)
 * @param {string} params.peakTime 피크 시간대 (선택)
 */
export async function generateMdCurationReport({
  district,
  kpi,
  topBooks,
  focusTopic = '',
  branchName = '',
  ageGroup = '',
  peakTime = '',
}) {
  const topListText = topBooks
    .slice(0, 8)
    .map(
      (b, i) =>
        `${i + 1}. ${b.title} (${b.hypothesis_category}) | 월판매 ${b.monthly_book_sales}권 | 핵심도서:${b.is_core_book} | 연계문구:${b.stationery_category}(${b.stationery_attach_rate}%)`
    )
    .join('\n');

  const ai = getGenAIClient();
  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        system_instruction:
          '당신은 교보문고 영업본부 소속 수석 도서·문구 MD AI 어시스턴트입니다. ' +
          '제공된 상권 데이터와 판매 지표를 바탕으로 점장 보고용 핵심 요약, 발주 전략, ' +
          '그리고 도서와 핫트랙스 문구를 결합한 묶음 매대 기획안을 실무에 바로 쓸 수 있게 작성하세요.',
        input:
          `[대상 상권]: ${district}\n` +
          `[지점명]: ${branchName || '지정 안 함'}\n` +
          `[주요 타겟 연령대]: ${ageGroup || '전 연령'}\n` +
          `[피크 시간대]: ${peakTime || '종일'}\n` +
          `[핵심 KPI]: 총 도서 ${kpi.totalBooks}종 / 핵심도서 비중 ${kpi.coreBookRatioPct}% / 핵심도서 판매 비중 ${kpi.coreSalesSharePct}% / 평균 문구 동반구매율 ${kpi.avgStationeryAttachRate}%\n` +
          `[MD 요청 기획 주제]: ${focusTopic || '상권 맞춤형 핵심도서·문구 크로스셀링 매대 강화'}\n\n` +
          `[상위 판매 도서 TOP 8]:\n${topListText}`,
        generation_config: {
          temperature: 0.5,
          max_output_tokens: 1100,
        },
      });

      const aiText = extractTextFromInteraction(interaction);
      if (aiText) {
        return {
          aiMode: 'gemini-api',
          model: DEFAULT_MODEL,
          report: aiText,
        };
      }
    } catch (err) {
      console.warn('[GeminiService] MD 리포트 API 호출 실패, 폴백 전환:', err.message);
    }
  }

  // API 키 미설정 시 데이터 기반 MD 리포트 폴백 생성
  const top1 = topBooks[0];
  const top2 = topBooks[1];
  const targetContextParts = [
    branchName ? `지점: ${branchName}` : '',
    ageGroup ? `타겟: ${ageGroup}` : '',
    peakTime ? `피크타임: ${peakTime}` : '',
  ].filter(Boolean);

  const fallbackReport = [
    `### [${district}${branchName ? ` · ${branchName}` : ''}] 점장 보고용 MD 발주·매대 기획 요약`,
    targetContextParts.length > 0
      ? `- **운영 조건:** ${targetContextParts.join(' / ')}`
      : '',
    `- **핵심 지표 진단:** 전체 ${kpi.totalBooks}종 중 핵심도서 비중은 **${kpi.coreBookRatioPct}%**이나, 실제 월간 판매량의 **${kpi.coreSalesSharePct}%**를 핵심도서가 견인하고 있습니다.`,
    `- **문구 연계 효과:** 평균 문구 동반구매율은 **${kpi.avgStationeryAttachRate}%**이며, 핵심도서 집중 매대 구성 시 객단가 상승 여력이 높습니다.`,
    focusTopic ? `- **중점 기획 방향:** ${focusTopic}` : '',
    ``,
    `### 권장 발주 및 매대 구성안`,
    top1
      ? `1. **전면 평대 1안 (${top1.hypothesis_category}):** *${top1.title}* (월 ${top1.monthly_book_sales}권) + **${top1.stationery_category}** (${top1.stationery_attach_rate}% 동반구매) 세트 진열`
      : '',
    top2
      ? `2. **연계 매대 2안 (${top2.hypothesis_category}):** *${top2.title}* (월 ${top2.monthly_book_sales}권) + **${top2.stationery_category}** (${top2.stationery_attach_rate}% 동반구매) 교차 배치`
      : '',
    `3. **안전재고 권고:** ${peakTime ? `${peakTime} 집중 수요에 대비해 ` : ''}핵심도서 상위 품목은 월간 판매량 대비 **115% 수준**으로 선제 발주하여 품절 손실을 예방하는 것을 권장합니다.`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    aiMode: 'rule-based-fallback',
    model: 'local-template',
    report: fallbackReport,
  };
}
