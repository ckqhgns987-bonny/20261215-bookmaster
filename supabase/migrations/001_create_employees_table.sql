-- ============================================================================
-- 001_create_employees_table.sql
-- 교보문고 사내 직원 계정 및 직무 권한(RBAC) 관리 테이블
-- 보안 원칙:
--   1) 비밀번호는 평문이 아닌 bcrypt 해시(password_hash)만 저장
--   2) 이메일·연락처 등 민감한 개인정보는 AES-256-GCM 암호문으로 저장
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.employees (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_no VARCHAR(20) NOT NULL UNIQUE,          -- 사번 (예: KB202001)
    name VARCHAR(50) NOT NULL,                        -- 직원명 (예: 김서연)
    department VARCHAR(80) NOT NULL,                  -- 소속 부서 (예: 영업관리·도서 MD 파트)
    role VARCHAR(20) NOT NULL CHECK (
        role IN ('bookmaster', 'md', 'manager', 'admin')
    ),                                                -- 직무 권한 (RBAC)
    branch_name VARCHAR(80) NOT NULL,                 -- 근무 지점명 (예: 강남/광화문오피스점)
    district_type VARCHAR(20) NOT NULL CHECK (
        district_type IN ('회사상권', '학군지역', '대학가상권', '본사')
    ),                                                -- 담당 상권 유형
    password_hash TEXT NOT NULL,                      -- bcrypt 해시 비밀번호
    email_encrypted TEXT,                             -- AES-256-GCM 암호화된 사내 이메일
    phone_encrypted TEXT,                             -- AES-256-GCM 암호화된 연락처
    is_active BOOLEAN NOT NULL DEFAULT TRUE,          -- 재직 여부
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 사번 및 지점별 빠른 조회를 위한 인덱스
CREATE INDEX IF NOT EXISTS idx_employees_employee_no ON public.employees (employee_no);
CREATE INDEX IF NOT EXISTS idx_employees_branch ON public.employees (branch_name, role);

-- Row Level Security (RLS) 활성화
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

-- 사내 백엔드 API(인증된 요청)에서 조회/관리가 가능하도록 기본 정책 설정
-- (운영 환경에서는 Supabase Auth JWT 또는 Service Role Key로 더욱 엄격하게 제한)
CREATE POLICY "Allow backend read employees"
    ON public.employees FOR SELECT
    USING (true);

CREATE POLICY "Allow backend insert employees"
    ON public.employees FOR INSERT
    WITH CHECK (true);
