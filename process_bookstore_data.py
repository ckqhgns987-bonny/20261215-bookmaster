"""
상권별 도서·문구 가설 검증용 통합 데이터 생성 스크립트
=====================================================
3개의 공공도서관 대출 데이터 CSV 파일(3040대출수.csv, 학군지대출수.csv, 20대 대출수.csv)을
읽어 전처리·카테고리 태깅·서점 POS/문구 동반구매 시뮬레이션을 수행한 뒤,
하나의 통합 CSV 파일(가설검증_상권별_도서문구_통합데이터.csv)로 저장합니다.
"""

import os
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd


# ==============================================================================
# 0. 상수 및 매핑 테이블 정의
# ==============================================================================

# 재현성(실행할 때마다 동일한 결과)을 보장하기 위한 난수 시드 고정
RANDOM_SEED: int = 42

# ISBN 부가기호 첫째 자리 코드 -> 독자대상 매핑 사전
READER_TARGET_MAP: Dict[str, str] = {
    "0": "교양",
    "1": "실용",
    "4": "청소년",
    "5": "학습참고서1(중고)",
    "6": "학습참고서2(초등)",
    "7": "아동",
    "9": "전문",
}

# KDC(한국십진분류법) 대분류 코드(첫째 자리) -> 주제 대분류 매핑 사전
KDC_MAJOR_MAP: Dict[str, str] = {
    "0": "총류",
    "1": "철학",
    "2": "종교",
    "3": "사회과학",
    "4": "자연과학",
    "5": "기술과학",
    "6": "예술",
    "7": "언어",
    "8": "문학",
    "9": "역사",
}

# 최종 출력 CSV의 정확한 컬럼 순서 (총 19개 컬럼)
FINAL_COLUMNS: List[str] = [
    "상권유형",
    "지점명",
    "데이터구분(실제공공/보완가데이터)",
    "가설핵심도서_여부",
    "가설_세부카테고리",
    "서명",
    "저자",
    "출판사",
    "출판년도",
    "ISBN",
    "ISBN부가기호",
    "독자대상",
    "KDC",
    "주제_대분류",
    "도서관_대출건수",
    "월간_도서판매량",
    "동반구매_문구카테고리",
    "문구_동반구매율",
    "월간_문구판매량",
]


# ==============================================================================
# 1단계: 원본 CSV 자동 인코딩 감지 및 전처리 함수
# ==============================================================================

def detect_encoding_and_header_row(file_path: Path) -> Tuple[str, int]:
    """
    CSV 파일의 인코딩(utf-8-sig 또는 cp949)을 자동으로 감지하고,
    실제 데이터 헤더('순위,서명')가 시작되는 행 번호(0부터 시작)를 찾습니다.
    """
    candidate_encodings = ["utf-8-sig", "cp949", "euc-kr"]

    for encoding in candidate_encodings:
        try:
            with open(file_path, "r", encoding=encoding) as file:
                for line_idx, line in enumerate(file):
                    # 따옴표와 공백을 제거한 뒤 '순위,서명'으로 시작하는 헤더 행 탐색
                    cleaned_line = line.replace('"', "").strip()
                    if cleaned_line.startswith("순위,서명"):
                        return encoding, line_idx
        except UnicodeDecodeError:
            # 해당 인코딩으로 읽지 못하면 다음 후보 인코딩 시도
            continue

    raise ValueError(f"파일의 인코딩 또는 헤더('순위,서명')를 찾을 수 없습니다: {file_path}")


def normalize_kdc_major(kdc_value: object) -> Tuple[str, str]:
    """
    KDC 값을 정규화하여 (정규화된 KDC 문자열, KDC 대분류 첫째 자리 코드)를 반환합니다.
    예: 엑셀에서 앞자리 0이 잘린 '4' -> '004' -> 대분류 '0'(총류),
        '327.04' -> '327.04' -> 대분류 '3'(사회과학)
    """
    if pd.isna(kdc_value) or str(kdc_value).strip() == "":
        return "", ""

    raw_str = str(kdc_value).strip()
    try:
        # 소수점이 있는 경우 정수부와 소수부를 분리해 정수부만 3자리(000~999)로 맞춤
        if "." in raw_str:
            int_part, dec_part = raw_str.split(".", 1)
            padded_int = str(int(int_part)).zfill(3)
            normalized = f"{padded_int}.{dec_part}"
        else:
            padded_int = str(int(float(raw_str))).zfill(3)
            normalized = padded_int
        return normalized, padded_int[0]
    except ValueError:
        # 숫자로 변환 불가능한 예외 문자열은 앞 글자만 안전하게 추출
        first_char = raw_str[0] if raw_str else ""
        return raw_str, first_char


def load_and_preprocess_csv(file_path: Path) -> pd.DataFrame:
    """
    원본 CSV 파일을 읽어 스키마를 통일하고 기본 전처리를 수행합니다.
    - 자동 인코딩 감지 및 메타데이터 행 건너뛰기
    - 불필요한 빈 컬럼(Unnamed) 제거
    - 대출건수 쉼표 제거 및 정수형(int) 변환
    - ISBN부가기호 5자리 문자열 통일 및 독자대상 매핑
    - KDC 대분류 기반 주제_대분류 매핑
    """
    encoding, header_row = detect_encoding_and_header_row(file_path)
    print(f"[로드 완료] {file_path.name} (인코딩: {encoding}, 헤더 행: {header_row + 1}번째 줄)")

    # ISBN, ISBN부가기호, KDC, 출판년도 등이 숫자로 왜곡되지 않도록 문자열(str)로 읽기
    df = pd.read_csv(
        file_path,
        encoding=encoding,
        skiprows=header_row,
        dtype=str,
    )

    # 1) 컬럼명 공백 제거 및 불필요한 빈 컬럼(Unnamed) 삭제
    df.columns = [col.strip() for col in df.columns]
    df = df.loc[:, ~df.columns.str.contains("^Unnamed", na=False)].copy()

    # 서명이 비어 있는 빈 행 제거
    df = df[df["서명"].notna() & (df["서명"].str.strip() != "")].copy()

    # 2) 텍스트 컬럼 앞뒤 공백 정리
    for col in ["서명", "저자", "출판사", "출판년도", "ISBN", "ISBN부가기호", "KDC"]:
        if col in df.columns:
            df[col] = df[col].fillna("").astype(str).str.strip()

    # 3) 대출건수 쉼표(,) 제거 후 정수형(int)으로 변환
    df["도서관_대출건수"] = (
        df["대출건수"]
        .fillna("0")
        .astype(str)
        .str.replace(",", "", regex=False)
        .str.strip()
        .astype(int)
    )

    # 4) ISBN부가기호를 5자리 문자열(zfill(5))로 통일하고 첫째 자리로 독자대상 매핑
    #    (소수점 '.0'이 붙어 있는 경우를 대비해 정수 문자열로 정리 후 5자리 채움)
    df["ISBN부가기호"] = (
        df["ISBN부가기호"]
        .str.replace(r"\.0$", "", regex=True)
        .apply(lambda x: x.zfill(5) if x.isdigit() else x)
    )
    df["독자대상코드"] = df["ISBN부가기호"].str[0]
    df["독자대상"] = df["독자대상코드"].map(READER_TARGET_MAP).fillna("기타")

    # 5) KDC 정규화 및 주제_대분류 매핑
    kdc_parsed = df["KDC"].apply(normalize_kdc_major)
    df["KDC"] = kdc_parsed.apply(lambda item: item[0])
    df["KDC_대분류코드"] = kdc_parsed.apply(lambda item: item[1])
    df["주제_대분류"] = df["KDC_대분류코드"].map(KDC_MAJOR_MAP).fillna("기타")

    # 실제 공공도서관 데이터임을 표시
    df["데이터구분(실제공공/보완가데이터)"] = "실제공공"

    return df


# ==============================================================================
# 2단계: 상권별 가설 세부 카테고리 태깅 및 학군지 보완 가데이터 생성
# ==============================================================================

def contains_any_keyword(text: str, keywords: List[str]) -> bool:
    """문자열(서명)에 지정된 키워드 중 하나라도 포함되어 있는지 검사합니다."""
    text_lower = str(text).lower()
    return any(kw.lower() in text_lower for kw in keywords)


def tag_office_district(df: pd.DataFrame) -> pd.DataFrame:
    """
    [가설 1] 회사 상권(3040대출수.csv 기반) 태깅
    - 돈관리/경제경영: KDC 32x 또는 관련 키워드 포함 -> Y
    - 직무/자기계발: KDC 5xx, 3xx 또는 관련 키워드 포함 -> Y
    - 힐링 에세이: KDC 814, 818 또는 관련 키워드 포함 -> Y
    - 그 외: 일반문학/기타 -> N
    """
    df = df.copy()
    df["상권유형"] = "회사상권"
    df["지점명"] = "강남/광화문오피스점"

    money_keywords = ["돈", "투자", "경제", "부자", "재테크", "주식", "부동산", "연금", "월급"]
    work_keywords = ["일", "업무", "기획", "AI", "챗GPT", "리더", "말하기", "심리", "협상", "트렌드"]
    healing_keywords = ["에세이", "산문", "행복", "위로", "마음"]

    def classify_row(row: pd.Series) -> Tuple[str, str]:
        kdc = str(row["KDC"])
        title = str(row["서명"])

        if kdc.startswith("32") or contains_any_keyword(title, money_keywords):
            return "돈관리/경제경영", "Y"
        if kdc.startswith("5") or kdc.startswith("3") or contains_any_keyword(title, work_keywords):
            return "직무/자기계발", "Y"
        if kdc.startswith("814") or kdc.startswith("818") or contains_any_keyword(title, healing_keywords):
            return "힐링 에세이", "Y"
        return "일반문학/기타", "N"

    tagged = df.apply(classify_row, axis=1)
    df["가설_세부카테고리"] = tagged.apply(lambda x: x[0])
    df["가설핵심도서_여부"] = tagged.apply(lambda x: x[1])
    return df


def create_school_supplement_data() -> pd.DataFrame:
    """
    [가설 2 보완 규칙]
    공공도서관 데이터 특성상 중·고등 학습참고서/문제집 비중이 적으므로,
    실제 대표 중·고등 참고서/문제집 40종을 보완 가데이터로 생성합니다.
    """
    # (서명, 저자, 출판사, 출판년도, ISBN부가기호, KDC)
    supplement_books = [
        ("수학의 정석 기본 수학(상)", "홍성대 지음", "성지출판", "2024", "53410", "410"),
        ("수학의 정석 기본 수학(하)", "홍성대 지음", "성지출판", "2024", "53410", "410"),
        ("수학의 정석 실력 수학 I", "홍성대 지음", "성지출판", "2024", "53410", "410"),
        ("수학의 정석 실력 수학 II", "홍성대 지음", "성지출판", "2024", "53410", "410"),
        ("수학의 정석 기본 미적분", "홍성대 지음", "성지출판", "2024", "53410", "414"),
        ("쎈 중등 수학 1-1", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "410"),
        ("쎈 중등 수학 2-1", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "410"),
        ("쎈 중등 수학 3-1", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "410"),
        ("쎈 고등 수학(상)", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "410"),
        ("쎈 고등 수학 I", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "410"),
        ("쎈 고등 확률과 통계", "홍범준 외 지음", "좋은책신사고", "2025", "53410", "413"),
        ("개념원리 중학 수학 1-1", "이홍섭 지음", "개념원리", "2025", "53410", "410"),
        ("개념원리 중학 수학 2-1", "이홍섭 지음", "개념원리", "2025", "53410", "410"),
        ("개념원리 RPM 고등 수학(상)", "이홍섭 지음", "개념원리", "2025", "53410", "410"),
        ("개념원리 고등 수학 II", "이홍섭 지음", "개념원리", "2025", "53410", "410"),
        ("일품 중등 수학 3-1", "좋은책신사고 편집부", "좋은책신사고", "2025", "53410", "410"),
        ("블랙라벨 고등 수학(상)", "진학사 편집부", "진학사", "2024", "53410", "410"),
        ("마더텅 수능기출문제집 국어 독서", "마더텅 편집부", "마더텅", "2026", "53710", "710"),
        ("마더텅 수능기출문제집 국어 문학", "마더텅 편집부", "마더텅", "2026", "53710", "710"),
        ("마더텅 수능기출문제집 수학 I", "마더텅 편집부", "마더텅", "2026", "53410", "410"),
        ("마더텅 수능기출문제집 영어 독해", "마더텅 편집부", "마더텅", "2026", "53740", "747"),
        ("마더텅 수능기출문제집 생명과학 I", "마더텅 편집부", "마더텅", "2026", "53470", "472"),
        ("자이스토리 고3 영어 독해 완성", "수경출판사 편집부", "수경출판사", "2026", "53740", "747"),
        ("자이스토리 고3 영어 어법·어휘", "수경출판사 편집부", "수경출판사", "2026", "53740", "745"),
        ("자이스토리 고3 수학 II", "수경출판사 편집부", "수경출판사", "2026", "53410", "410"),
        ("자이스토리 고3 국어 문학", "수경출판사 편집부", "수경출판사", "2026", "53710", "710"),
        ("완자 고등 통합과학", "비상교육 편집부", "비상교육", "2025", "53400", "400"),
        ("완자 고등 물리학 I", "비상교육 편집부", "비상교육", "2025", "53420", "420"),
        ("완자 고등 화학 I", "비상교육 편집부", "비상교육", "2025", "53430", "430"),
        ("완자 고등 통합사회", "비상교육 편집부", "비상교육", "2025", "53300", "300"),
        ("오투 중등 과학 1-1", "비상교육 편집부", "비상교육", "2025", "53400", "400"),
        ("오투 중등 과학 2-1", "비상교육 편집부", "비상교육", "2025", "53400", "400"),
        ("오투 중등 과학 3-1", "비상교육 편집부", "비상교육", "2025", "53400", "400"),
        ("EBS 수능특강 국어영역 독서", "한국교육방송공사", "EBS", "2026", "53710", "710"),
        ("EBS 수능특강 영어영역 영어", "한국교육방송공사", "EBS", "2026", "53740", "740"),
        ("EBS 수능특강 수학영역 수학 I", "한국교육방송공사", "EBS", "2026", "53410", "410"),
        ("천일문 기본(Basic) 영어 구문", "김기훈 지음", "쎄듀", "2025", "53740", "745"),
        ("워드마스터 수능 2000", "전병철 지음", "이투스북", "2025", "53740", "744"),
        ("예비 매3비 매일 지문 3개씩 푸는 비문학", "안인숙 지음", "키출판사", "2025", "53710", "710"),
        ("최태성의 별별한국사 고등 한국사", "최태성 지음", "이투스북", "2025", "53910", "911"),
    ]

    rows = []
    # 학군지 상위권 도서 수준(320~780)의 현실적인 시드 대출건수 생성
    simulated_loans = np.random.randint(320, 781, size=len(supplement_books))

    for idx, (title, author, publisher, year, add_code, kdc) in enumerate(supplement_books):
        normalized_kdc, kdc_major = normalize_kdc_major(kdc)
        reader_code = add_code[0]
        rows.append(
            {
                "상권유형": "학군지역",
                "지점명": "대치/목동학군점",
                "데이터구분(실제공공/보완가데이터)": "보완가데이터",
                "가설핵심도서_여부": "Y",
                "가설_세부카테고리": "학습참고서/문제집",
                "서명": title,
                "저자": author,
                "출판사": publisher,
                "출판년도": year,
                "ISBN": f"97911999{idx + 1:05d}",
                "ISBN부가기호": add_code.zfill(5),
                "독자대상코드": reader_code,
                "독자대상": READER_TARGET_MAP.get(reader_code, "학습참고서1(중고)"),
                "KDC": normalized_kdc,
                "KDC_대분류코드": kdc_major,
                "주제_대분류": KDC_MAJOR_MAP.get(kdc_major, "기타"),
                "도서관_대출건수": int(simulated_loans[idx]),
            }
        )

    return pd.DataFrame(rows)


def tag_school_district(df: pd.DataFrame) -> pd.DataFrame:
    """
    [가설 2] 학군 밀집 지역(학군지대출수.csv 기반) 태깅 + 중·고등 문제집 보완 40행 병합
    - 독자대상코드 5(중고 학습참고서) 또는 6(초등 학습참고서) -> 학습참고서/문제집 (Y)
    - 독자대상코드 4(청소년) -> 청소년 교양 (N)
    - 독자대상코드 7(아동) -> 아동 학습·교양 (N)
    """
    df = df.copy()
    df["상권유형"] = "학군지역"
    df["지점명"] = "대치/목동학군점"

    def classify_row(row: pd.Series) -> Tuple[str, str]:
        reader_code = str(row["독자대상코드"])
        if reader_code in {"5", "6"}:
            return "학습참고서/문제집", "Y"
        if reader_code == "4":
            return "청소년 교양", "N"
        if reader_code == "7":
            return "아동 학습·교양", "N"
        return "기타 학습·교양", "N"

    tagged = df.apply(classify_row, axis=1)
    df["가설_세부카테고리"] = tagged.apply(lambda x: x[0])
    df["가설핵심도서_여부"] = tagged.apply(lambda x: x[1])

    # 중·고등 대표 참고서/문제집 보완 가데이터 40행 생성 후 병합
    supplement_df = create_school_supplement_data()
    combined_df = pd.concat([df, supplement_df], ignore_index=True)
    return combined_df


def tag_university_district(df: pd.DataFrame) -> pd.DataFrame:
    """
    [가설 3] 대학가 상권(20대 대출수.csv 기반) 태깅
    - 전공/학술: 독자대상코드 9(전문) 또는 KDC 4xx(자연과학), 5xx(기술과학) -> Y
    - 외국어/어학: KDC 7xx(언어) 또는 관련 키워드 포함 -> Y
    - 취업/자격증/실용: 독자대상코드 1(실용) 또는 관련 키워드 포함 -> Y
    - 그 외: 일반교양/사회 -> N
    """
    df = df.copy()
    df["상권유형"] = "대학가상권"
    df["지점명"] = "신촌/안암대학가점"

    lang_keywords = ["영어", "토익", "오픽", "일본어", "중국어", "어학", "문법", "회화"]
    career_keywords = ["취업", "자격증", "면접", "자소서", "컴활", "한국사", "공무원", "코딩", "파이썬"]

    def classify_row(row: pd.Series) -> Tuple[str, str]:
        reader_code = str(row["독자대상코드"])
        kdc = str(row["KDC"])
        title = str(row["서명"])

        if reader_code == "9" or kdc.startswith("4") or kdc.startswith("5"):
            return "전공/학술", "Y"
        if kdc.startswith("7") or contains_any_keyword(title, lang_keywords):
            return "외국어/어학", "Y"
        if reader_code == "1" or contains_any_keyword(title, career_keywords):
            return "취업/자격증/실용", "Y"
        return "일반교양/사회", "N"

    tagged = df.apply(classify_row, axis=1)
    df["가설_세부카테고리"] = tagged.apply(lambda x: x[0])
    df["가설핵심도서_여부"] = tagged.apply(lambda x: x[1])
    return df


# ==============================================================================
# 3단계: 서점 POS 판매량 및 문구류 동반구매 시뮬레이션 (공개 통계 기반 세분화 가중치)
# ==============================================================================

# 상권·세부카테고리별 판매 가중치 범위 (최소배수, 최대배수)
# 산출 근거:
# - 대한출판문화협회 「2025년 한국 출판생산 통계」: 발행부수 비중 학습참고서 23.8%(1위), 아동 19.2%, 사회과학 14.5%, 문학 12.4%
# - 국립중앙도서관 「도서관 정보나루」: 공공도서관 대출은 문학(35~46%) 집중 → 서점 구매 전환율은 소모성·실용서일수록 높음
# - 교보문고(2024~2025 동향): ETF·투자서 +100% 이상 성장, AI 활용 자기계발서 급부상, 시·에세이 +17.1% 신장
# - 예스24(연령별 동향): 수험서·자격증·외국어 구매층의 60~70% 이상이 20~30대에 집중
CATEGORY_SALES_WEIGHT_RANGE: Dict[Tuple[str, str], Tuple[float, float]] = {
    # [가설 1] 회사상권 (강남/광화문오피스점)
    ("회사상권", "돈관리/경제경영"): (2.70, 3.30),   # 중심값 3.00배 (ETF·투자서 급성장 + 직장인 자산관리)
    ("회사상권", "직무/자기계발"): (2.50, 3.10),     # 중심값 2.80배 (AI 활용서 급부상 + 도서구입비 복지 지출)
    ("회사상권", "힐링 에세이"): (2.10, 2.60),       # 중심값 2.35배 (에세이 +17.1% 신장, 대여와 일부 경합)
    # [가설 2] 학군지역 (대치/목동학군점)
    ("학군지역", "학습참고서/문제집"): (3.10, 3.60), # 중심값 3.35배 (발행부수 23.8% 1위 + 필기·풀이 소모성 최고)
    # [가설 3] 대학가상권 (신촌/안암대학가점)
    ("대학가상권", "취업/자격증/실용"): (2.80, 3.40), # 중심값 3.10배 (20~30대 구매 비중 60~70% + 필기 필수)
    ("대학가상권", "외국어/어학"): (2.60, 3.20),     # 중심값 2.90배 (토익·오픽 등 시즌성 반복 구매)
    ("대학가상권", "전공/학술"): (2.30, 2.90),       # 중심값 2.60배 (전공 필수 구매, 중고·대여 일부 분산)
}

# 비핵심 도서(N) 기본 기준선 가중치 범위 (문학 등 대여 중심 카테고리 기준 = 1.00배)
NON_CORE_WEIGHT_RANGE: Tuple[float, float] = (0.85, 1.15)


def simulate_pos_and_stationery(df: pd.DataFrame) -> pd.DataFrame:
    """
    공공도서관 대출건수를 시드(Seed)로 활용하여 오프라인 서점의
    월간 도서판매량, 동반구매 문구카테고리, 문구 동반구매율(%), 월간 문구판매량을 생성합니다.
    상권·카테고리별로 실제 출판/서점 공개 통계에 근거해 세분화된 판매 가중치를 적용합니다.
    """
    df = df.copy()

    monthly_book_sales: List[int] = []
    stationery_categories: List[str] = []
    stationery_rates: List[float] = []
    monthly_stationery_sales: List[int] = []

    for _, row in df.iterrows():
        district = row["상권유형"]
        is_core = row["가설핵심도서_여부"]
        category = row["가설_세부카테고리"]
        loans = int(row["도서관_대출건수"])

        # 1) 월간 도서판매량 시뮬레이션
        #    서울 전체 연간 대출건수의 20%(0.18~0.22)를 개별 지점 1곳의 월간 기준치로 환산
        base_scale = np.random.uniform(0.18, 0.22)
        if is_core == "Y":
            # 상권·카테고리별 통계 기반 세분화 가중치 적용
            w_min, w_max = CATEGORY_SALES_WEIGHT_RANGE.get((district, category), (2.20, 3.50))
            weight = np.random.uniform(w_min, w_max)
        else:
            # 비핵심 도서는 기준선(0.85배~1.15배, 중심값 1.0배) 적용
            weight = np.random.uniform(*NON_CORE_WEIGHT_RANGE)

        book_sales = max(1, int(round(loans * base_scale * weight)))
        monthly_book_sales.append(book_sales)

        # 2) 상권별 동반구매 문구카테고리 및 동반구매율(%) 시뮬레이션
        if district == "대학가상권" and is_core == "Y":
            st_cat = str(np.random.choice(["플래너/스터디노트", "필기구/형광펜"]))
            st_rate = round(float(np.random.uniform(35.0, 60.0)), 1)
        elif district == "학군지역" and category == "학습참고서/문제집" and is_core == "Y":
            st_cat = str(np.random.choice(["오답노트/연습장", "필기구/타이머"]))
            st_rate = round(float(np.random.uniform(25.0, 45.0)), 1)
        elif district == "회사상권" and is_core == "Y":
            st_cat = str(np.random.choice(["업무용 다이어리/다꾸", "고급 볼펜/메모지"]))
            st_rate = round(float(np.random.uniform(15.0, 30.0)), 1)
        else:
            st_cat = str(np.random.choice(["문구 미연계", "일반 소품"]))
            st_rate = round(float(np.random.uniform(3.0, 10.0)), 1)

        # 3) 월간 문구판매량 계산 (월간 도서판매량 × 동반구매율)
        st_sales = int(round(book_sales * (st_rate / 100.0)))

        stationery_categories.append(st_cat)
        stationery_rates.append(st_rate)
        monthly_stationery_sales.append(st_sales)

    df["월간_도서판매량"] = monthly_book_sales
    df["동반구매_문구카테고리"] = stationery_categories
    df["문구_동반구매율"] = stationery_rates
    df["월간_문구판매량"] = monthly_stationery_sales

    return df


# ==============================================================================
# 4단계: 통합 저장 및 가설 검증 요약 리포트 출력
# ==============================================================================

def print_verification_summary(merged_df: pd.DataFrame) -> None:
    """
    상권별 총 도서 수, 가설 핵심 도서 판매 비중(%), 문구류 동반구매율 평균 등
    3가지 가설이 데이터상 명확히 검증되는지 확인할 수 있는 요약표를 출력합니다.
    """
    print("\n" + "=" * 85)
    print(" [가설 검증 통합 데이터 요약 리포트]")
    print("=" * 85)

    summary_rows = []
    for district in ["회사상권", "학군지역", "대학가상권"]:
        sub = merged_df[merged_df["상권유형"] == district]
        core_sub = sub[sub["가설핵심도서_여부"] == "Y"]

        total_books = len(sub)
        core_books = len(core_sub)
        total_sales = int(sub["월간_도서판매량"].sum())
        core_sales = int(core_sub["월간_도서판매량"].sum())
        core_sales_ratio = (core_sales / total_sales * 100.0) if total_sales > 0 else 0.0

        avg_st_rate_all = sub["문구_동반구매율"].mean()
        avg_st_rate_core = core_sub["문구_동반구매율"].mean() if len(core_sub) > 0 else 0.0
        total_st_sales = int(sub["월간_문구판매량"].sum())

        summary_rows.append(
            {
                "상권유형": district,
                "총_도서수(종)": total_books,
                "핵심도서수(종)": core_books,
                "핵심도서_판매비중(%)": round(core_sales_ratio, 2),
                "전체_문구동반구매율_평균(%)": round(avg_st_rate_all, 2),
                "핵심도서_문구동반구매율_평균(%)": round(avg_st_rate_core, 2),
                "월간_총도서판매량(권)": total_sales,
                "월간_총문구판매량(개)": total_st_sales,
            }
        )

    summary_df = pd.DataFrame(summary_rows)
    print(summary_df.to_string(index=False))

    print("\n" + "-" * 85)
    print(" [상권별 세부 카테고리 도서 수 및 판매량 비중]")
    print("-" * 85)
    cat_summary = (
        merged_df.groupby(["상권유형", "가설핵심도서_여부", "가설_세부카테고리"], as_index=False)
        .agg(
            도서수=("서명", "count"),
            월간_도서판매량=("월간_도서판매량", "sum"),
            평균_문구동반구매율=("문구_동반구매율", "mean"),
            월간_문구판매량=("월간_문구판매량", "sum"),
        )
    )
    cat_summary["평균_문구동반구매율"] = cat_summary["평균_문구동반구매율"].round(2)

    # 상권 내 판매량 비중(%) 계산
    district_totals = merged_df.groupby("상권유형")["월간_도서판매량"].transform("sum")
    merged_totals = merged_df.groupby("상권유형")["월간_도서판매량"].sum().to_dict()
    cat_summary["상권내_판매비중(%)"] = (
        cat_summary.apply(
            lambda r: round(r["월간_도서판매량"] / merged_totals[r["상권유형"]] * 100.0, 2),
            axis=1,
        )
    )
    cat_summary = cat_summary.sort_values(
        by=["상권유형", "가설핵심도서_여부", "월간_도서판매량"],
        ascending=[True, False, False],
    )
    print(cat_summary.to_string(index=False))
    print("=" * 85)


def main() -> None:
    """전체 데이터 처리 파이프라인을 순서대로 실행합니다."""
    # 난수 시드 고정 (재현성 확보)
    np.random.seed(RANDOM_SEED)

    # 현재 스크립트가 위치한 작업 폴더 기준 경로 설정
    base_dir = Path(__file__).resolve().parent

    office_file = base_dir / "3040대출수.csv"
    school_file = base_dir / "학군지대출수.csv"
    univ_file = base_dir / "20대 대출수.csv"
    output_file = base_dir / "가설검증_상권별_도서문구_통합데이터.csv"

    # 입력 파일 존재 여부 확인
    for f in [office_file, school_file, univ_file]:
        if not f.exists():
            raise FileNotFoundError(f"필수 원본 파일을 찾을 수 없습니다: {f}")

    # 1단계: 원본 CSV 전처리 및 스키마 통일
    print("\n[1단계] 원본 CSV 파일 로드 및 전처리 시작...")
    df_office_raw = load_and_preprocess_csv(office_file)
    df_school_raw = load_and_preprocess_csv(school_file)
    df_univ_raw = load_and_preprocess_csv(univ_file)

    # 2단계: 상권 매핑 및 가설 세부 카테고리 태깅 (+ 학군지 보완 40행 포함)
    print("\n[2단계] 상권 매핑 및 가설 세부 카테고리 태깅 중...")
    df_office = tag_office_district(df_office_raw)
    df_school = tag_school_district(df_school_raw)
    df_univ = tag_university_district(df_univ_raw)

    # 3개 상권 데이터 하나로 병합
    merged_df = pd.concat([df_office, df_school, df_univ], ignore_index=True)

    # 3단계: 서점 POS 판매량 및 문구류 동반구매 시뮬레이션 결합
    print("[3단계] 서점 POS 월간 도서판매량 및 문구류 동반구매 데이터 시뮬레이션 중...")
    merged_df = simulate_pos_and_stationery(merged_df)

    # 4단계: 최종 컬럼 순서 정렬 및 utf-8-sig 인코딩 저장
    final_df = merged_df[FINAL_COLUMNS].copy()
    final_df.to_csv(output_file, index=False, encoding="utf-8-sig")
    print(f"\n[4단계 완료] 통합 CSV 파일 저장 성공: {output_file}")
    print(f"총 저장 행 수: {len(final_df):,}행 / 컬럼 수: {len(final_df.columns)}개")

    # 검증 요약 리포트 출력
    print_verification_summary(final_df)


if __name__ == "__main__":
    main()
