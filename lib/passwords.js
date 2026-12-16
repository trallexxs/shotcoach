/**
 * Password hashing (scrypt). Passwords themselves are never stored or logged:
 * only a random salt and the one-way hash, so nobody — not even the admin —
 * can read a password back. The admin can only set a new one.
 */

import crypto from "node:crypto";

const scrypt = (password, salt) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, key) => (error ? reject(error) : resolve(key))),
  );

/** → { hash, salt } as hex strings */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt);
  return { hash: hash.toString("hex"), salt: salt.toString("hex") };
}

/** Constant-time check of a password against a stored hash/salt. */
export async function verifyPassword(password, { hash, salt } = {}) {
  if (!hash || !salt) {
    await scrypt(password, crypto.randomBytes(16)); // same timing either way
    return false;
  }
  const computed = await scrypt(password, Buffer.from(salt, "hex"));
  const stored = Buffer.from(hash, "hex");
  return stored.length === computed.length && crypto.timingSafeEqual(stored, computed);
}

/** Easy-to-read random password for admin resets, e.g. "Kp7m-Qx3r-Tn9w". */
export function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(12);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}
