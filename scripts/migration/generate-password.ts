import argon2 from "argon2";
import { randomBytes } from "node:crypto";

export async function generatePasswordHash() {
  const password = randomBytes(32).toString("hex");

  return argon2.hash(password, {
    type: argon2.argon2id,
  });
}