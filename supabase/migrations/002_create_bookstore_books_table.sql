-- ============================================================================
-- 002_create_bookstore_books_table.sql
-- 상권별 도서·문구 통합 데이터 적재 테이블 (1,540건)
-- 원본 파일: 가설검증_상권별_도서문구_통합데이터.csv
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.bookstore_books (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    district_type VARCHAR(20) NOT NULL,               -- 상권유형 (회사상권 / 학군지역 / 대학가상권)
    branch_name VARCHAR(80) NOT NULL,                 -- 지점명 (강남/광화문오피스점 등)
    data_source VARCHAR(30) NOT NULL,                 -- 데이터구분 (실제공공 / 보완가데이터)
    is_core_book CHAR(1) NOT NULL CHECK (is_core_book IN ('Y', 'N')), -- 가설핵심도서_여부
    hypothesis_category VARCHAR(60) NOT NULL,         -- 가설_세부카테고리
    title TEXT NOT NULL,                              -- 서명
    author TEXT,                                      -- 저자
    publisher VARCHAR(120),                           -- 출판사
    publish_year VARCHAR(20),                         -- 출판년도
    isbn VARCHAR(30),                                 -- ISBN
    isbn_add_code VARCHAR(10),                        -- ISBN부가기호 (5자리 문자열)
    reader_target VARCHAR(40),                        -- 독자대상
    kdc VARCHAR(20),                                  -- KDC 분류번호
    subject_major VARCHAR(40),                        -- 주제_대분류
    library_loans INTEGER NOT NULL DEFAULT 0,         -- 도서관_대출건수
    monthly_book_sales INTEGER NOT NULL DEFAULT 0,    -- 월간_도서판매량
    stationery_category VARCHAR(60),                  -- 동반구매_문구카테고리
    stationery_attach_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00, -- 문구_동반구매율(%)
    monthly_stationery_sales INTEGER NOT NULL DEFAULT 0,        -- 월간_문구판매량
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 상권별·카테고리별·판매량순 조회 성능을 높이기 위한 인덱스
CREATE INDEX IF NOT EXISTS idx_books_district_core
    ON public.bookstore_books (district_type, is_core_book);

CREATE INDEX IF NOT EXISTS idx_books_category_sales
    ON public.bookstore_books (district_type, hypothesis_category, monthly_book_sales DESC);

-- Row Level Security (RLS) 활성화
ALTER TABLE public.bookstore_books ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read bookstore_books"
    ON public.bookstore_books FOR SELECT
    USING (true);

CREATE POLICY "Allow insert bookstore_books"
    ON public.bookstore_books FOR INSERT
    WITH CHECK (true);
