/**
 * 교보문고 사내 도서·문구 큐레이션 AI 대시보드 프론트엔드 스크립트 (public/app.js)
 * ============================================================================
 * - 사내 로그인 인증 및 세션 유지 (Bearer Token)
 * - 상권별 KPI 카드 및 Chart.js 시각화 차트 렌더링
 * - 북마스터 다중 단서 역추적 AI & 매장 MD 발주·매대 리포트 연동
 * - 보안 원칙: 모든 동적 텍스트는 textContent로 렌더링하여 XSS를 원천 차단합니다.
 */

const TOKEN_STORAGE_KEY = 'kyobo_dashboard_token';

const state = {
  token: sessionStorage.getItem(TOKEN_STORAGE_KEY) || '',
  user: null,
  selectedDistrict: '전체',
  districtChart: null,
  categoryChart: null,
};

// DOM 요소 참조
const loginScreen = document.getElementById('login-screen');
const dashboardScreen = document.getElementById('dashboard-screen');
const loginForm = document.getElementById('login-form');
const employeeNoInput = document.getElementById('employee-no');
const passwordInput = document.getElementById('employee-password');
const loginErrorEl = document.getElementById('login-error');

const dataModeBadge = document.getElementById('data-mode-badge');
const userRoleBadge = document.getElementById('user-role-badge');
const userNameLabel = document.getElementById('user-name-label');
const userBranchLabel = document.getElementById('user-branch-label');
const logoutBtn = document.getElementById('logout-btn');

const districtTabsEl = document.getElementById('district-tabs');
const kpiCoreSalesShare = document.getElementById('kpi-core-sales-share');
const kpiCoreRatioSub = document.getElementById('kpi-core-ratio-sub');
const kpiAvgAttach = document.getElementById('kpi-avg-attach');
const kpiCoreAttachSub = document.getElementById('kpi-core-attach-sub');
const kpiBookSales = document.getElementById('kpi-book-sales');
const kpiTotalBooksSub = document.getElementById('kpi-total-books-sub');
const kpiStationerySales = document.getElementById('kpi-stationery-sales');
const categoryChartCaption = document.getElementById('category-chart-caption');

const bookmasterForm = document.getElementById('bookmaster-form');
const bookmasterQueryInput = document.getElementById('bookmaster-query');
const bookmasterBtn = document.getElementById('bookmaster-btn');
const bookmasterResult = document.getElementById('bookmaster-result');

const mdReportForm = document.getElementById('md-report-form');
const mdBranchNameInput = document.getElementById('md-branch-name');
const mdAgeGroupInput = document.getElementById('md-age-group');
const mdPeakTimeInput = document.getElementById('md-peak-time');
const mdCopyLine1 = document.getElementById('md-copy-line1');
const mdCopyLine2 = document.getElementById('md-copy-line2');
const mdFocusTopicInput = document.getElementById('md-focus-topic');
const mdReportBtn = document.getElementById('md-report-btn');
const mdRbacNotice = document.getElementById('md-rbac-notice');
const mdReportResult = document.getElementById('md-report-result');

const recommendationsTbody = document.getElementById('recommendations-tbody');
const bookFilterInput = document.getElementById('book-filter-input');
const bookFilterBtn = document.getElementById('book-filter-btn');
const bookResetBtn = document.getElementById('book-reset-btn');

const quickSearchForm = document.getElementById('quick-book-search-form');
const quickSearchInput = document.getElementById('quick-book-search-input');
const quickCoreFilter = document.getElementById('quick-book-core-filter');
const quickSearchCount = document.getElementById('quick-search-count');
const quickSearchResultWrap = document.getElementById('quick-search-result-wrap');
const quickSearchTbody = document.getElementById('quick-search-tbody');
const quickSearchResetBtn = document.getElementById('quick-book-reset-btn');

/**
 * 직무 코드를 한글 직책명으로 변환합니다.
 */
function formatRoleName(role) {
  const roleMap = {
    md: '도서 MD',
    bookmaster: '북마스터',
    manager: '점장',
    admin: '관리자',
  };
  return roleMap[role] || role;
}

/**
 * 인증 토큰을 포함해 백엔드 API를 호출하는 공통 함수입니다.
 */
async function apiRequest(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await response.json();
  } else {
    const rawText = await response.text();
    throw new Error(
      `서버 응답 형식 오류 (HTTP ${response.status}): ${rawText.slice(0, 80) || 'JSON 응답이 아닙니다.'}`
    );
  }

  if (response.status === 401 && state.token) {
    // 세션이 만료된 경우 자동 로그아웃 처리
    handleLogout();
    throw new Error(data.message || '인증 세션이 만료되었습니다.');
  }

  if (!response.ok || !data.success) {
    throw new Error(data.message || '요청 처리 중 오류가 발생했습니다.');
  }

  return data;
}

/**
 * 로그인 화면과 대시보드 화면을 전환합니다.
 */
function showDashboard(user, options = {}) {
  state.user = user;
  loginScreen.hidden = true;
  dashboardScreen.hidden = false;
  window.scrollTo({ top: 0, behavior: 'instant' });

  // 브라우저 뒤로가기 시 로그인 화면으로 돌아갈 수 있도록 히스토리 상태 추가
  if (!options.skipHistory && window.location.hash !== '#dashboard') {
    window.history.pushState({ view: 'dashboard' }, '', '#dashboard');
  }

  userRoleBadge.textContent = formatRoleName(user.role);
  userNameLabel.textContent = `${user.name} (${user.employeeNo})`;
  userBranchLabel.textContent = user.branchName;

  // 직무 권한(RBAC)에 따라 MD 전용 발주 리포트 버튼 활성화 여부 결정
  const canGenerateMdReport = ['md', 'manager', 'admin'].includes(user.role);
  mdReportBtn.disabled = !canGenerateMdReport;
  mdBranchNameInput.disabled = !canGenerateMdReport;
  mdAgeGroupInput.disabled = !canGenerateMdReport;
  mdPeakTimeInput.disabled = !canGenerateMdReport;
  mdFocusTopicInput.disabled = !canGenerateMdReport;
  mdRbacNotice.hidden = canGenerateMdReport;
  applyDistrictPreset(state.selectedDistrict);
}

/**
 * 선택된 상권에 맞는 기본 지점명·연령대·타임 프리셋을 채웁니다.
 */
function applyDistrictPreset(district) {
  const presets = {
    회사상권: {
      branchName: '광화문점',
      ageGroup: '직장인',
      peakTime: '평일',
    },
    학군지역: {
      branchName: '대치/목동학군점',
      ageGroup: '초중고',
      peakTime: '평일',
    },
    대학가상권: {
      branchName: '신촌/안암대학가점',
      ageGroup: '대학생',
      peakTime: '평일',
    },
    전체: {
      branchName: '전 지점 통합',
      ageGroup: '직장인',
      peakTime: '평일',
    },
  };
  const preset = presets[district] || presets['전체'];
  mdBranchNameInput.value = preset.branchName;
  mdAgeGroupInput.value = preset.ageGroup;
  mdPeakTimeInput.value = preset.peakTime;
  updateMdRecommendedCopy();
}

/**
 * 지점·연령대·타임 선택 조합에 따라 2줄 추천 매대 문구를 즉시 생성합니다.
 */
function updateMdRecommendedCopy() {
  const branch = mdBranchNameInput.value || '광화문점';
  const ageGroup = mdAgeGroupInput.value || '직장인';
  const peakTime = mdPeakTimeInput.value || '평일';

  const copyTable = {
    '직장인_평일': [
      `"점심시간 10분, ${branch} 직장인의 커리어와 자산을 키우는 핵심 서가"`,
      '추천 구성: 경제경영·자기계발 베스트셀러 + 고급 볼펜·업무용 다이어리 묶음 매대',
    ],
    '직장인_주말': [
      `"주말의 여유, ${branch}에서 만나는 마음 충전 에세이와 재테크 인사이트"`,
      '추천 구성: 힐링 에세이·돈관리 신간 + 만년필·감성 북마크·노트 크로스셀링 매대',
    ],
    '대학생_평일': [
      `"공강 시간 집중 UP! ${branch} 전공·어학·취업 실전 대비 핵심 큐레이션"`,
      '추천 구성: 전공/자격증·외국어 도서 + 스터디 플래너·형광펜·메모지 세트 매대',
    ],
    '대학생_주말': [
      `"스펙과 취향을 함께 채우는 ${branch} 주말 캠퍼스 추천 도서전"`,
      '추천 구성: 취업/어학 인기서·인문교양 + 다꾸/필기구·독서대 연계 매대',
    ],
    '초중고_평일': [
      `"방과 후 성적 점프! ${branch} 학군 맞춤 핵심 참고서 & 오답 정복 코너"`,
      '추천 구성: 학습참고서·문제집 + 오답노트·3색 볼펜·집중 타이머 문구 묶음 매대',
    ],
    '초중고_주말': [
      `"주말 가족과 함께 고르는 ${branch} 개념 완성 참고서 & 과학 교양 베스트"`,
      '추천 구성: 과목별 베스트 문제집·청소년 교양 + 스터디 플래너·필기구 세트 매대',
    ],
  };

  const key = `${ageGroup}_${peakTime}`;
  const [line1, line2] = copyTable[key] || copyTable['직장인_평일'];
  mdCopyLine1.textContent = line1;
  mdCopyLine2.textContent = line2;
}

function handleLogout(fromPopState = false) {
  state.token = '';
  state.user = null;
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  dashboardScreen.hidden = true;
  loginScreen.hidden = false;
  bookmasterResult.hidden = true;
  mdReportResult.hidden = true;
  window.scrollTo({ top: 0, behavior: 'instant' });

  if (!fromPopState && window.location.hash === '#dashboard') {
    window.history.replaceState({ view: 'login' }, '', '#login');
  }
}

/**
 * 상권별 요약 지표와 차트, 추천 도서 목록을 불러옵니다.
 */
async function loadDashboardData() {
  const district = encodeURIComponent(state.selectedDistrict);

  const [summaryData, recsData] = await Promise.all([
    apiRequest(`/api/dashboard/summary?district=${district}`),
    apiRequest(`/api/dashboard/recommendations?district=${district}&limit=10`),
  ]);

  dataModeBadge.textContent =
    summaryData.dataMode === 'supabase' ? 'Supabase DB 연결' : '로컬 CSV 안전 모드';

  renderKpis(summaryData.kpi);
  renderDistrictChart(summaryData.districtComparison);
  renderCategoryChart(summaryData.categoryBreakdown);
  renderRecommendationsTable(recsData.recommendations);
}

/**
 * 상단 KPI 카드 4개를 안전하게 업데이트합니다.
 */
function renderKpis(kpi) {
  kpiCoreSalesShare.textContent = `${kpi.coreSalesSharePct}%`;
  kpiCoreRatioSub.textContent = `전체 도서 중 핵심도서 종수 비중 ${kpi.coreBookRatioPct}% (${kpi.coreBookCount}종)`;

  kpiAvgAttach.textContent = `${kpi.avgStationeryAttachRate}%`;
  kpiCoreAttachSub.textContent = `핵심도서 평균 동반구매율 ${kpi.coreAvgStationeryAttachRate}%`;

  kpiBookSales.textContent = `${kpi.totalBookSales.toLocaleString()}권`;
  kpiTotalBooksSub.textContent = `관리 도서 총 ${kpi.totalBooks.toLocaleString()}종`;

  kpiStationerySales.textContent = `${kpi.totalStationerySales.toLocaleString()}개`;
}

/**
 * 상권별 핵심도서 판매 비중 & 문구 동반구매율 비교 차트를 그립니다.
 */
function renderDistrictChart(comparison) {
  const ctx = document.getElementById('district-chart').getContext('2d');
  if (state.districtChart) {
    state.districtChart.destroy();
  }

  state.districtChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: comparison.map((d) => `${d.districtType}`),
      datasets: [
        {
          label: '핵심도서 판매 비중 (%)',
          data: comparison.map((d) => d.coreSalesSharePct),
          backgroundColor: '#242b5e',
          borderRadius: 6,
        },
        {
          label: '평균 문구 동반구매율 (%)',
          data: comparison.map((d) => d.avgStationeryAttachRate),
          backgroundColor: '#4dac27',
          borderRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          max: 100,
          ticks: {
            callback: (val) => `${val}%`,
          },
        },
      },
    },
  });
}

/**
 * 세부 카테고리별 월간 판매량 TOP 7 가로 막대 차트를 그립니다.
 */
function renderCategoryChart(categories) {
  const top7 = categories.slice(0, 7);
  categoryChartCaption.textContent = `${state.selectedDistrict} 기준`;

  const ctx = document.getElementById('category-chart').getContext('2d');
  if (state.categoryChart) {
    state.categoryChart.destroy();
  }

  state.categoryChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: top7.map((c) => c.category),
      datasets: [
        {
          label: '월간 도서 판매량 (권)',
          data: top7.map((c) => c.totalBookSales),
          backgroundColor: '#3c468e',
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
      },
    },
  });
}

/**
 * 발주 추천 TOP 목록 또는 검색 결과를 테이블에 렌더링합니다. (XSS 방지: textContent 사용)
 */
function renderRecommendationsTable(items, isSearchResult = false) {
  recommendationsTbody.textContent = '';

  if (!items || items.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 9;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = '조건에 일치하는 도서 데이터가 없습니다.';
    emptyTr.appendChild(emptyTd);
    recommendationsTbody.appendChild(emptyTr);
    return;
  }

  items.forEach((item, index) => {
    const tr = document.createElement('tr');

    const rank = item.rank || index + 1;
    const district = item.districtType || item.district_type || '-';
    const isCore =
      typeof item.isCoreBook === 'boolean'
        ? item.isCoreBook
        : item.is_core_book === 'Y';
    const title = item.title || '-';
    const author = item.author || '';
    const category = item.hypothesisCategory || item.hypothesis_category || '-';
    const bookSales = item.monthlyBookSales ?? item.monthly_book_sales ?? 0;
    const statCat = item.stationeryCategory || item.stationery_category || '-';
    const attachRate = item.stationeryAttachRate ?? item.stationery_attach_rate ?? 0;
    const suggestion =
      item.displaySuggestion ||
      (attachRate >= 20 ? '도서+문구 묶음 전면 매대 추천' : '상권 핵심 평대 우선 진열');

    const tdRank = document.createElement('td');
    tdRank.textContent = isSearchResult ? `검색 ${rank}` : String(rank);
    tr.appendChild(tdRank);

    const tdDistrict = document.createElement('td');
    tdDistrict.textContent = district;
    tr.appendChild(tdDistrict);

    const tdCore = document.createElement('td');
    const coreSpan = document.createElement('span');
    coreSpan.className = isCore ? 'pill-core' : 'pill-normal';
    coreSpan.textContent = isCore ? '핵심도서' : '일반도서';
    tdCore.appendChild(coreSpan);
    tr.appendChild(tdCore);

    const tdTitle = document.createElement('td');
    const strongTitle = document.createElement('strong');
    strongTitle.textContent = title;
    tdTitle.appendChild(strongTitle);
    if (author) {
      const authorBr = document.createElement('div');
      authorBr.style.fontSize = '0.78rem';
      authorBr.style.color = '#5c667a';
      authorBr.textContent = author;
      tdTitle.appendChild(authorBr);
    }
    tr.appendChild(tdTitle);

    const tdCat = document.createElement('td');
    tdCat.textContent = category;
    tr.appendChild(tdCat);

    const tdSales = document.createElement('td');
    tdSales.textContent = `${Number(bookSales).toLocaleString()}권`;
    tr.appendChild(tdSales);

    const tdStatCat = document.createElement('td');
    tdStatCat.textContent = statCat;
    tr.appendChild(tdStatCat);

    const tdAttach = document.createElement('td');
    tdAttach.textContent = `${attachRate}%`;
    tr.appendChild(tdAttach);

    const tdSug = document.createElement('td');
    tdSug.textContent = suggestion;
    tr.appendChild(tdSug);

    recommendationsTbody.appendChild(tr);
  });
}

/* ==========================================================================
   이벤트 리스너 등록
   ========================================================================== */

// 시연용 데모 계정 버튼 클릭 시 자동 입력
document.querySelectorAll('.btn-demo').forEach((btn) => {
  btn.addEventListener('click', () => {
    employeeNoInput.value = btn.dataset.emp || '';
    passwordInput.value = btn.dataset.pw || '';
    loginErrorEl.hidden = true;
  });
});

// 로그인 폼 제출
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginErrorEl.hidden = true;

  try {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        employeeNo: employeeNoInput.value.trim(),
        password: passwordInput.value,
      }),
    });

    state.token = res.token;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    showDashboard(res.user);
    await loadDashboardData();
  } catch (err) {
    loginErrorEl.textContent = err.message;
    loginErrorEl.hidden = false;
  }
});

// 로그아웃 버튼 클릭
logoutBtn.addEventListener('click', () => handleLogout(false));

// 브라우저 뒤로가기(←) 버튼 클릭 시 대시보드에서 로그인 화면으로 복귀
window.addEventListener('popstate', () => {
  if (window.location.hash !== '#dashboard' && state.token) {
    handleLogout(true);
  }
});

// 상권 선택 탭 클릭
districtTabsEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;

  document.querySelectorAll('.tab-btn').forEach((el) => el.classList.remove('active'));
  btn.classList.add('active');

  state.selectedDistrict = btn.dataset.district || '전체';
  applyDistrictPreset(state.selectedDistrict);
  bookFilterInput.value = '';
  await loadDashboardData();
});

// 북마스터 AI 고객 응대 폼 제출
bookmasterForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = bookmasterQueryInput.value.trim();
  if (query.length < 2) return;

  bookmasterBtn.disabled = true;
  bookmasterBtn.textContent = '검색 중...';
  bookmasterResult.hidden = false;
  bookmasterResult.textContent = 'AI가 사내 도서 데이터베이스를 분석 중입니다...';

  try {
    const res = await apiRequest('/api/ai/bookmaster-search', {
      method: 'POST',
      body: JSON.stringify({
        district: state.selectedDistrict,
        query,
      }),
    });

    bookmasterResult.textContent = `[모드: ${res.aiMode}]\n\n${res.answer}`;
  } catch (err) {
    bookmasterResult.textContent = `오류: ${err.message}`;
  } finally {
    bookmasterBtn.disabled = false;
    bookmasterBtn.textContent = 'AI 도서 찾기';
  }
});

// 지점·연령대·타임 선택 변경 시 2줄 추천 매대 문구 즉시 갱신
[mdBranchNameInput, mdAgeGroupInput, mdPeakTimeInput].forEach((selectEl) => {
  selectEl.addEventListener('change', updateMdRecommendedCopy);
});

// 매장 MD 발주·매대 기획 리포트 생성
mdReportForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const focusTopic = mdFocusTopicInput.value.trim();

  mdReportBtn.disabled = true;
  mdReportBtn.textContent = '생성 중...';
  mdReportResult.hidden = false;
  mdReportResult.textContent = '상권 판매 지표와 동반구매율을 바탕으로 리포트를 작성 중입니다...';

  try {
    const res = await apiRequest('/api/ai/md-report', {
      method: 'POST',
      body: JSON.stringify({
        district: state.selectedDistrict,
        branchName: mdBranchNameInput.value.trim(),
        ageGroup: mdAgeGroupInput.value.trim(),
        peakTime: mdPeakTimeInput.value.trim(),
        focusTopic,
      }),
    });

    mdReportResult.textContent = `[모드: ${res.aiMode}]\n\n${res.report}`;
  } catch (err) {
    mdReportResult.textContent = `오류: ${err.message}`;
  } finally {
    mdReportBtn.disabled = false;
    mdReportBtn.textContent = '기획 리포트 생성';
  }
});

// 테이블 키워드 검색 (버튼 + Enter 키 지원) 및 초기화
async function runTableFilterSearch() {
  const q = bookFilterInput.value.trim();
  if (!q) {
    await loadDashboardData();
    return;
  }

  try {
    const district = encodeURIComponent(state.selectedDistrict);
    const keyword = encodeURIComponent(q);
    const res = await apiRequest(
      `/api/dashboard/books?district=${district}&q=${keyword}&limit=20`
    );
    renderRecommendationsTable(res.books, true);
  } catch (err) {
    alert(err.message);
  }
}

bookFilterBtn.addEventListener('click', runTableFilterSearch);
bookFilterInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runTableFilterSearch();
  }
});

bookResetBtn.addEventListener('click', async () => {
  bookFilterInput.value = '';
  await loadDashboardData();
});

// 사내 도서 통합 검색 전용 패널 렌더링 (XSS 방지: textContent 사용)
function renderQuickSearchResults(books, totalMatched) {
  quickSearchTbody.textContent = '';
  quickSearchResultWrap.hidden = false;
  quickSearchCount.textContent = `총 ${totalMatched.toLocaleString()}건 (상위 ${books.length}건 표시)`;

  if (!books || books.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = 7;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = '검색 조건에 일치하는 도서가 없습니다.';
    emptyTr.appendChild(emptyTd);
    quickSearchTbody.appendChild(emptyTr);
    return;
  }

  books.forEach((book) => {
    const tr = document.createElement('tr');
    const isCore = book.is_core_book === 'Y';

    const tdDistrict = document.createElement('td');
    tdDistrict.textContent = book.district_type || '-';
    tr.appendChild(tdDistrict);

    const tdCore = document.createElement('td');
    const coreSpan = document.createElement('span');
    coreSpan.className = isCore ? 'pill-core' : 'pill-normal';
    coreSpan.textContent = isCore ? '핵심도서' : '일반도서';
    tdCore.appendChild(coreSpan);
    tr.appendChild(tdCore);

    const tdTitle = document.createElement('td');
    const strongTitle = document.createElement('strong');
    strongTitle.textContent = book.title || '-';
    tdTitle.appendChild(strongTitle);
    if (book.author) {
      const subAuthor = document.createElement('div');
      subAuthor.style.fontSize = '0.78rem';
      subAuthor.style.color = '#5c667a';
      subAuthor.textContent = book.author;
      tdTitle.appendChild(subAuthor);
    }
    tr.appendChild(tdTitle);

    const tdPub = document.createElement('td');
    tdPub.textContent = `${book.publisher || '-'} (${book.publish_year || '-'})`;
    tr.appendChild(tdPub);

    const tdShelf = document.createElement('td');
    tdShelf.textContent = `${book.subject_major || '일반'} · KDC ${book.kdc || '-'}`;
    tr.appendChild(tdShelf);

    const tdStats = document.createElement('td');
    tdStats.textContent = `대출 ${Number(book.library_loans || 0).toLocaleString()} / 판매 ${Number(book.monthly_book_sales || 0).toLocaleString()}권`;
    tr.appendChild(tdStats);

    const tdStat = document.createElement('td');
    tdStat.textContent = `${book.stationery_category || '-'} (${book.stationery_attach_rate ?? 0}%)`;
    tr.appendChild(tdStat);

    quickSearchTbody.appendChild(tr);
  });
}

quickSearchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = quickSearchInput.value.trim();
  const isCore = quickCoreFilter.value;

  quickSearchCount.textContent = '검색 중...';
  try {
    const district = encodeURIComponent(state.selectedDistrict);
    const keyword = encodeURIComponent(q);
    const res = await apiRequest(
      `/api/dashboard/books?district=${district}&q=${keyword}&isCore=${isCore}&limit=30`
    );
    renderQuickSearchResults(res.books, res.totalMatched);
  } catch (err) {
    quickSearchCount.textContent = '검색 오류';
    alert(err.message);
  }
});

quickSearchResetBtn.addEventListener('click', () => {
  quickSearchInput.value = '';
  quickCoreFilter.value = '';
  quickSearchCount.textContent = '검색 대기';
  quickSearchResultWrap.hidden = true;
  quickSearchTbody.textContent = '';
});

// 페이지 최초 로드 시 기존 로그인 세션 복구 시도
(async function initApp() {
  if (!state.token) return;

  try {
    const me = await apiRequest('/api/auth/me');
    showDashboard(me.user);
    await loadDashboardData();
  } catch {
    handleLogout();
  }
})();
