/**
 * 사내 민감정보 보안 및 암호화 유틸리티 (utils/crypto.js)
 * =====================================================================
 * - 비밀번호: bcryptjs 단방향 해시(복호화 불가능) 적용
 * - 개인정보(이메일, 연락처 등): AES-256-GCM 대칭키 암호화 후 DB 저장
 */

import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const ALGORITHM = 'aes-256-gcm';
const BCRYPT_SALT_ROUNDS = 10;

/**
 * .env의 DATA_ENCRYPTION_KEY(64자리 hex)를 32바이트 버퍼로 변환합니다.
 * 키가 없거나 길이가 잘못된 경우 개발용 기본 키에서 SHA-256으로 32바이트를 유도합니다.
 */
function getEncryptionKey() {
  const rawKey = process.env.DATA_ENCRYPTION_KEY || '';
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  return crypto.createHash('sha256').update(rawKey || 'kyobo-dev-fallback-key').digest();
}

/**
 * 평문 비밀번호를 bcrypt 해시로 변환합니다. (DB 저장 전 필수 호출)
 */
export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, BCRYPT_SALT_ROUNDS);
}

/**
 * 로그인 시 입력된 비밀번호와 DB의 bcrypt 해시가 일치하는지 검증합니다.
 */
export async function verifyPassword(plainPassword, hashedPassword) {
  return bcrypt.compare(plainPassword, hashedPassword);
}

/**
 * 민감한 개인정보(이메일, 전화번호 등)를 AES-256-GCM으로 암호화합니다.
 * 반환 형식: "iv(hex):authTag(hex):encryptedData(hex)"
 */
export function encryptSensitiveText(plainText) {
  if (!plainText) return null;

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12); // GCM 권장 12바이트 난수 IV
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(String(plainText), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');

  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * DB에 저장된 AES-256-GCM 암호문을 원문으로 복호화합니다.
 */
export function decryptSensitiveText(cipherText) {
  if (!cipherText) return null;

  const parts = String(cipherText).split(':');
  if (parts.length !== 3) {
    throw new Error('올바르지 않은 암호화 데이터 형식입니다.');
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

  let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}
