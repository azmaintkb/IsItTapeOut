import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function signBytes(pem: string, bytes: Buffer): Buffer {
  return sign(null, bytes, createPrivateKey(pem));
}

export function verifyBytes(publicPem: string, bytes: Buffer, signature: Buffer): boolean {
  return verify(null, bytes, createPublicKey(publicPem), signature);
}

