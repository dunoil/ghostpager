import { randomBytes } from "node:crypto";
import type { IdGenerator } from "../core/types.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Base32 text (RFC 4648 alphabet, no padding) of the given bytes. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Pager IDs: 16 random bytes (128 bits, above the 80 bit minimum of R1.6). */
export const cryptoIds: IdGenerator = {
  pagerId: () => base32(randomBytes(16)),
  messageId: () => base32(randomBytes(10)),
};
