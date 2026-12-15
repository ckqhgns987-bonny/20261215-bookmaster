/**
 * 보안 인증 토큰(HMAC-SHA256) 및 직무 권한(RBAC) 검증 미들웨어 (middleware/authMiddleware.js)
 * ============================================================================
 * - 로그인 성공 시 사원 정보를 담은 서명된 세션 토큰을 발급합니다.
 * - API 요청 시 Authorization: Bearer <토큰> 헤더를 검사하여 위변조·만료를 차단합니다.
 * - requireRole()을 통해 북마스터 / 매장 MD / 점장 직무별 접근 권한을 제어합니다.
 */

import crypto from 'crypto';

const TOKEN_EXPIRY_SECONDS = 60 * 60 * 8; // 사내 근무 시간 기준 8시간 유효

/**
 * .env의 SESSION_SECRET 값을 반환합니다.
 */
function getSessionSecret() {
  return (
    process.env.SESSION_SECRET ||
    'kyobo_internal_dashboard_dev_secret_change_in_prod'
  );
}

/**
 * 사원 정보를 담은 서명된 세션 토큰을 생성합니다.
 * 형식: "<base64url 인코딩된 페이로드>.<HMAC-SHA256 서명>"
 * @param {Object} payload 사원 식별 정보 (employee_no, name, role 등)
 * @returns {string} 서명된 토큰 문자열
 */
export function signSessionToken(payload) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const fullPayload = {
    ...payload,
    iat: nowSeconds,
    exp: nowSeconds + TOKEN_EXPIRY_SECONDS,
  };

  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString(
    'base64url'
  );

  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${signature}`;
}

/**
 * 전달받은 세션 토큰의 서명과 만료 시간을 검증하고 페이로드를 반환합니다.
 * @param {string} token 클라이언트가 보낸 토큰
 * @returns {Object | null} 검증 성공 시 페이로드, 실패 시 null
 */
export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSignature] = parts;

  const expectedSignature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  // 타이밍 공격(Timing Attack)을 막기 위해 길이가 같을 때 timingSafeEqual로 비교
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    );
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSeconds) {
      return null; // 토큰 만료
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * [Express 미들웨어] 로그인 인증 여부를 확인합니다.
 * 유효한 Bearer 토큰이 없으면 401 Unauthorized 응답을 반환합니다.
 */
export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: '사내 인증 토큰이 필요합니다. 먼저 로그인해 주세요.',
    });
  }

  const token = authHeader.slice(7).trim();
  const decoded = verifySessionToken(token);

  if (!decoded) {
    return res.status(401).json({
      success: false,
      message: '인증 세션이 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.',
    });
  }

  // 이후 라우터에서 로그인한 직원 정보를 꺼내 쓸 수 있도록 req.user에 저장
  req.user = decoded;
  next();
}

/**
 * [Express 미들웨어] 직무 권한(RBAC)을 검사합니다.
 * @param  {...string} allowedRoles 허용할 직무 목록 (예: 'md', 'manager', 'admin')
 */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: '인증 정보가 없습니다.',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `접근 권한이 부족합니다. (현재 직무: ${req.user.role}, 필요 권한: ${allowedRoles.join(', ')})`,
      });
    }

    next();
  };
}
