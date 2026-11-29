import { hash, verify } from "@node-rs/argon2";
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH } from "./validation";

const options = {
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

const dummyHash =
  "$argon2id$v=19$m=19456,t=2,p=1$mfjqBt0xIpW24db80aMW2A$ZNepYTKX2Sz73aJyAaqWTFj7/UdvEdj5fzpogKEbi5s";

export async function hashPassword(password: string): Promise<string> {
  if (password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    throw new Error("Password is outside the supported bounds.");
  }
  return hash(password, options);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  if (password.length > PASSWORD_MAX_BYTES) return false;
  try {
    return await verify(passwordHash, password, options);
  } catch {
    return false;
  }
}

export async function verifyAgainstDummyPassword(password: string): Promise<boolean> {
  await verifyPassword(dummyHash, password);
  return false;
}
