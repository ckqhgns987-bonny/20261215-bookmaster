-- ============================================================================
-- 003_create_curation_logs_table.sql
-- 매장 도서 MD 발주 추천 & 북마스터 AI 고객 응대 이력 저장 테이블
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.curation_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_no VARCHAR(20) NOT NULL,                 -- 요청 직원 사번
    district_type VARCHAR(20) NOT NULL,               -- 대상 상권 (회사상권 / 학군지역 / 대학가상권)
    action_type VARCHAR(30) NOT NULL CHECK (
        action_type IN ('bookmaster_search', 'md_curation_report', 'order_recommendation')
    ),                                                -- 기능 유형
    query_text TEXT NOT NULL,                         -- 직원 입력 질문 또는 조건
    ai_response TEXT,                                 -- Gemini AI 생성 응답 요약
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 직원별·최근 이력 조회용 인덱스
CREATE INDEX IF NOT EXISTS idx_curation_logs_emp_created
    ON public.curation_logs (employee_no, created_at DESC);

-- Row Level Security (RLS) 활성화
ALTER TABLE public.curation_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read curation_logs"
    ON public.curation_logs FOR SELECT
    USING (true);

CREATE POLICY "Allow insert curation_logs"
    ON public.curation_logs FOR INSERT
    WITH CHECK (true);
