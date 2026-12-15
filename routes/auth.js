/**
 * 사내 직원 보안 인증 라우터 (routes/auth.js)
 * ============================================================================
 * - POST /api/auth/login : 사번·비밀번호 검증 후 HMAC 서명 세션 토큰 발급
 * - GET  /api/auth/me    : 현재 로그인한 직원의 정보 및 직무 권한(RBAC) 조회
 */

import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { verifyPassword, decryptSensitiveText } from '../utils/crypto.js';
import { getSupabaseClient } from '../utils/supabaseClient.js';
import { getFallbackEmployees } from '../utils/csvFallback.js';
import { signSessionToken, requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * 로그인 무차별 대입(Brute-Force) 공격 방어용 속도 제한 미들웨어
 * - 15분 동안 동일 IP에서 최대 20회까지만 로그인 시도를 허용합니다.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '로그인 시도 횟수가 너무 많습니다. 15분 후 다시 시도해 주세요.',
  },
});

/**
 * 직무(role)별 사내 대시보드 접근 가능 기능 목록을 반환합니다.
 */
function getPermissionsByRole(role) {
  switch (role) {
    case 'manager':
    case 'admin':
      return ['dashboard:read', 'curation:ai', 'order:recommend', 'report:all'];
    case 'md':
      return ['dashboard:read', 'curation:ai', 'order:recommend'];
    case 'bookmaster':
    default:
      return ['dashboard:read', 'curation:ai'];
  }
}

/**
 * 사번 문자열의 기본 유효성을 검사합니다. (영문·숫자·하이픈만 허용, 최대 20자)
 */
function sanitizeEmployeeNo(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,20}$/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * POST /api/auth/login
 * 사번(employeeNo)과 비밀번호(password)를 검증하여 세션 토큰을 발급합니다.
 */
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const rawEmployeeNo = req.body?.employeeNo || req.body?.employee_no || '';
    const password = req.body?.password || '';

    const employeeNo = sanitizeEmployeeNo(rawEmployeeNo);
    if (!employeeNo || typeof password !== 'string' || password.length < 4) {
      return res.status(400).json({
        success: false,
        message: '올바른 사번과 비밀번호(4자 이상)를 입력해 주세요.',
      });
    }

    let employee = null;
    let authMode = 'supabase';
    const supabase = getSupabaseClient();

    if (supabase) {
      // Supabase가 연결된 경우: employees 테이블에서 사번으로 조회
      const { data, error } = await supabase
        .from('employees')
        .select(
          'id, employee_no, name, department, role, branch_name, district_type, password_hash, email_encrypted, is_active'
        )
        .eq('employee_no', employeeNo)
        .eq('is_active', true)
        .maybeSingle();

      if (error) {
        console.error('[Auth] Supabase 직원 조회 오류:', error.message);
        return res.status(500).json({
          success: false,
          message: '인증 서버 조회 중 오류가 발생했습니다.',
        });
      }
      employee = data;
    } else {
      // Supabase 미연결 시: 로컬 데모 직원 폴백 목록에서 조회
      authMode = 'csv-fallback';
      const demoEmployees = await getFallbackEmployees();
      employee = demoEmployees.find(
        (emp) => emp.employee_no === employeeNo && emp.is_active
      );
    }

    if (!employee) {
      return res.status(401).json({
        success: false,
        message: '사번 또는 비밀번호가 올바르지 않습니다.',
      });
    }

    // bcrypt 해시 비밀번호 검증
    const isMatch = await verifyPassword(password, employee.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: '사번 또는 비밀번호가 올바르지 않습니다.',
      });
    }

    // 암호화된 사내 이메일 안전 복호화 (복호화 실패 시 빈 문자열 처리)
    let decryptedEmail = '';
    if (employee.email_encrypted) {
      try {
        decryptedEmail = decryptSensitiveText(employee.email_encrypted);
      } catch {
        decryptedEmail = '';
      }
    }

    const userPayload = {
      id: employee.id,
      employeeNo: employee.employee_no,
      name: employee.name,
      department: employee.department,
      role: employee.role,
      branchName: employee.branch_name,
      districtType: employee.district_type,
      email: decryptedEmail,
      permissions: getPermissionsByRole(employee.role),
    };

    const token = signSessionToken(userPayload);

    return res.json({
      success: true,
      message: `${employee.name}님, 환영합니다.`,
      authMode,
      token,
      user: userPayload,
    });
  } catch (err) {
    console.error('[Auth] 로그인 처리 예외:', err.message);
    return res.status(500).json({
      success: false,
      message: '로그인 처리 중 서버 오류가 발생했습니다.',
    });
  }
});

/**
 * GET /api/auth/me
 * 현재 로그인한 직원의 정보와 권한을 반환합니다. (인증 필수)
 */
router.get('/me', requireAuth, (req, res) => {
  return res.json({
    success: true,
    user: req.user,
  });
});

export default router;
