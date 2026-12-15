-- ============================================================================
-- 004_create_feedbacks_table.sql
-- 매장 북마스터 및 도서 MD 현장 피드백·개선 의견 저장 테이블
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.feedbacks (
    id BIGSERIAL PRIMARY KEY,
    nickname VARCHAR(50) NOT NULL DEFAULT '익명 북마스터', -- 작성자 닉네임
    content TEXT NOT NULL,                                  -- 피드백 내용
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()       -- 작성 일시
);

-- 최신 피드백 순으로 빠르게 조회하기 위한 인덱스
CREATE INDEX IF NOT EXISTS idx_feedbacks_created_at
    ON public.feedbacks (created_at DESC);

-- Row Level Security (RLS) 활성화 (사내 보안 정책)
ALTER TABLE public.feedbacks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read feedbacks"
    ON public.feedbacks FOR SELECT
    USING (true);

CREATE POLICY "Allow insert feedbacks"
    ON public.feedbacks FOR INSERT
    WITH CHECK (true);
