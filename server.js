/**
 * 교보문고 사내 도서·문구 큐레이션 AI 대시보드 메인 서버 (server.js)
 * =====================================================================
 * - Express 웹 서버를 실행하고 보안 미들웨어(Helmet, Rate Limit)를 적용합니다.
 * - 1단계: 기본 서버 구동 및 상태 확인(/api/health)
 * - 3단계: 사내 보안 인증(/api/auth) 및 상권별 대시보드 데이터 조회(/api/dashboard) 연결
 */

import express from 'express';
import dotenv from 'dotenv';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';

import authRouter from './routes/auth.js';
import dashboardRouter from './routes/dashboard.js';
import aiRouter from './routes/ai.js';
import { isSupabaseConfigured } from './utils/supabaseClient.js';

// 1. .env 파일에 저장된 환경변수(GEMINI_API_KEY, SUPABASE_URL, PORT 등) 불러오기
dotenv.config();

// 2. ES Module 환경에서 현재 폴더 경로(__dirname) 구하기
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 3. Express 앱 생성 및 포트 번호 설정 (.env에 PORT가 없으면 기본값 3000 사용)
const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Vercel 등 리버스 프록시 환경에서 X-Forwarded-For 헤더를 신뢰하도록 설정 (rate-limit 오류 방지)
app.set('trust proxy', 1);

// 4. 기본 보안 미들웨어 설정
//    - helmet(): 클릭재킹, XSS 등 주요 웹 보안 위협을 막는 HTTP 보안 헤더 자동 추가
app.use(
  helmet({
    contentSecurityPolicy: false, // 추후 프론트엔드 차트/폰트 CDN 연동을 위해 유연하게 설정
  })
);

// 5. 요청 속도 제한 (Rate Limiting): 비정상적인 대량 요청(DDoS/무차별 대입 공격) 방어
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15분 기준
  max: 200,                 // 15분 동안 IP당 최대 200회 요청 허용
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  },
});
app.use('/api/', apiLimiter);

// 6. JSON 형식의 요청 본문(req.body)을 읽을 수 있도록 설정 (크기 제한 1MB로 보안 강화)
app.use(express.json({ limit: '1mb' }));

// 7. 정적 파일 폴더(public) 연결 — 추후 5단계에서 HTML/CSS/JS 화면을 띄울 때 사용
app.use(express.static(path.join(__dirname, 'public')));

// 8. 서버 정상 작동 여부 및 환경변수 연결 상태 확인 API
app.get('/api/health', (req, res) => {
  // 실제 비밀키 값은 절대 노출하지 않고, '설정 여부(true/false)'만 안전하게 반환합니다.
  const isGeminiConfigured =
    Boolean(process.env.GEMINI_API_KEY) &&
    process.env.GEMINI_API_KEY !== 'your_google_gemini_api_key_here';

  const supabaseReady = isSupabaseConfigured();

  res.json({
    success: true,
    service: '교보문고 사내 도서·문구 큐레이션 AI 대시보드',
    status: 'running',
    port: PORT,
    envStatus: {
      geminiConfigured: isGeminiConfigured,
      supabaseConfigured: supabaseReady,
      dataMode: supabaseReady ? 'supabase' : 'csv-fallback',
    },
    timestamp: new Date().toISOString(),
  });
});

// 9. [3~4단계] 사내 인증, 대시보드, Gemini AI API 라우터 연결
app.use('/api/auth', authRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/ai', aiRouter);

// 10. 존재하지 않는 API 경로(404) 처리
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: '요청하신 API 경로를 찾을 수 없습니다.',
  });
});

// 11. 전역 에러 핸들러 (내부 오류 스택이 클라이언트에 노출되지 않도록 차단)
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  res.status(err.status || 500).json({
    success: false,
    message: '서버 내부 처리 중 오류가 발생했습니다.',
  });
});

// 12. 서버 시작 (로컬 실행 시에만 포트 바인딩, Vercel 서버리스 환경에서는 app만 내보냄)
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log('==========================================================');
    console.log(` [교보문고 사내 대시보드] 서버가 실행되었습니다!`);
    console.log(` 접속 주소: http://localhost:${PORT}/api/health`);
    console.log('==========================================================');
  });
}

export default app;
