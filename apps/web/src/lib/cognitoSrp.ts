/**
 * Amazon Cognito USER_SRP_AUTH sign-in in the browser, with no SDK: BigInt maths and WebCrypto.
 * Follows the protocol used by amazon-cognito-identity-js (AuthenticationHelper). The password never leaves
 * the browser; Cognito receives only the SRP proof. No client secret is involved (public app client).
 *
 * Only `cognitoRequest` talks to the network. `passwordClaim` is pure, so it can be checked against
 * another implementation with fixed inputs.
 */

// RFC 5054 / RFC 3526 3072-bit group, g = 2 (the group Cognito uses).
const N_HEX =
  "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF";
const N = BigInt(`0x${N_HEX}`);
const G = 2n;

const enc = new TextEncoder();

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/** Hex of a non-negative integer, padded so it reads as a positive two's-complement value (Cognito's padHex). */
export function padHex(value: bigint | string): string {
  let hex = typeof value === "string" ? value : value.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  else if ("89abcdefABCDEF".includes(hex[0])) hex = `00${hex}`;
  return hex;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const bytesToHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const toBuffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", toBuffer(bytes))));
}
const hexHash = (hex: string) => sha256Hex(hexToBytes(hex));

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", toBuffer(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, toBuffer(data)));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const bytesToBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** Cognito's format: unpadded day of month, zero-padded time, e.g. "Sat Dec 5 09:05:07 UTC 2026". */
export function cognitoTimestamp(now: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const two = (n: number) => String(n).padStart(2, "0");
  return `${days[now.getUTCDay()]} ${months[now.getUTCMonth()]} ${now.getUTCDate()} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())} UTC ${now.getUTCFullYear()}`;
}

export interface SrpSession {
  /** Private random value a (as hex). */
  smallA: bigint;
  /** Public value A = g^a mod N. */
  largeA: bigint;
}

export function newSrpSession(randomHex?: string): SrpSession {
  const hex = randomHex ?? bytesToHex(crypto.getRandomValues(new Uint8Array(128)));
  const smallA = BigInt(`0x${hex}`) % N;
  const largeA = modPow(G, smallA, N);
  if (largeA % N === 0n) throw new Error("Illegal SRP parameter A");
  return { smallA, largeA };
}

/** Computes the PASSWORD_VERIFIER challenge responses. Pure apart from WebCrypto. */
export async function passwordClaim(args: {
  session: SrpSession;
  userPoolId: string;
  userIdForSrp: string;
  password: string;
  srpB: string;
  salt: string;
  secretBlock: string;
  now: Date;
}): Promise<{ USERNAME: string; PASSWORD_CLAIM_SECRET_BLOCK: string; TIMESTAMP: string; PASSWORD_CLAIM_SIGNATURE: string }> {
  const B = BigInt(`0x${args.srpB}`);
  if (B % N === 0n) throw new Error("Illegal SRP parameter B");
  const poolName = args.userPoolId.split("_")[1];
  const k = BigInt(`0x${await hexHash(`${padHex(N)}${padHex(G)}`)}`);
  const u = BigInt(`0x${await hexHash(`${padHex(args.session.largeA)}${padHex(B)}`)}`);
  if (u === 0n) throw new Error("Illegal SRP parameter u");
  const userPassHash = await sha256Hex(enc.encode(`${poolName}${args.userIdForSrp}:${args.password}`));
  const x = BigInt(`0x${await hexHash(`${padHex(BigInt(`0x${args.salt}`))}${userPassHash}`)}`);
  const base = (((B - k * modPow(G, x, N)) % N) + N) % N;
  const S = modPow(base, args.session.smallA + u * x, N);

  // HKDF-SHA256 (one block): key = HMAC(HMAC(u, S), "Caldera Derived Key" || 0x01)[0:16]
  const prk = await hmac(hexToBytes(padHex(u)), hexToBytes(padHex(S)));
  const okm = await hmac(prk, concat(enc.encode("Caldera Derived Key"), new Uint8Array([1])));
  const key = okm.slice(0, 16);

  const timestamp = cognitoTimestamp(args.now);
  const message = concat(enc.encode(poolName), enc.encode(args.userIdForSrp), base64ToBytes(args.secretBlock), enc.encode(timestamp));
  const signature = bytesToBase64(await hmac(key, message));
  return { USERNAME: args.userIdForSrp, PASSWORD_CLAIM_SECRET_BLOCK: args.secretBlock, TIMESTAMP: timestamp, PASSWORD_CLAIM_SIGNATURE: signature };
}

// ---------------------------------------------------------------------------------------------------------
// Network calls to the Cognito user pool API (public, unauthenticated endpoints).

export interface CognitoConfig {
  region: string;
  userPoolId: string;
  clientId: string;
}

export interface Tokens {
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

export type SignInResult =
  | { kind: "signed-in"; tokens: Tokens }
  | { kind: "new-password-required"; session: string; username: string };

async function cognitoRequest<T>(config: CognitoConfig, target: string, body: unknown): Promise<T> {
  const response = await fetch(`https://cognito-idp.${config.region}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}` },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const type = String(payload.__type ?? "").split("#").pop();
    const message = typeof payload.message === "string" ? payload.message : "Sign-in failed.";
    throw new Error(type === "NotAuthorizedException" ? "Incorrect username or password." : type === "UserNotFoundException" ? "Incorrect username or password." : message);
  }
  return payload as T;
}

interface AuthResponse {
  ChallengeName?: string;
  ChallengeParameters?: Record<string, string>;
  Session?: string;
  AuthenticationResult?: { IdToken: string; AccessToken: string; RefreshToken?: string; ExpiresIn: number };
}

const toTokens = (r: NonNullable<AuthResponse["AuthenticationResult"]>, previousRefresh?: string): Tokens => ({
  idToken: r.IdToken,
  accessToken: r.AccessToken,
  refreshToken: r.RefreshToken ?? previousRefresh,
  expiresAt: Date.now() + r.ExpiresIn * 1000,
});

export async function signIn(config: CognitoConfig, username: string, password: string): Promise<SignInResult> {
  const session = newSrpSession();
  const start = await cognitoRequest<AuthResponse>(config, "InitiateAuth", {
    AuthFlow: "USER_SRP_AUTH",
    ClientId: config.clientId,
    AuthParameters: { USERNAME: username, SRP_A: session.largeA.toString(16) },
  });
  if (start.ChallengeName !== "PASSWORD_VERIFIER" || !start.ChallengeParameters) throw new Error(`Unexpected sign-in step: ${start.ChallengeName ?? "none"}.`);
  const p = start.ChallengeParameters;
  const responses = await passwordClaim({ session, userPoolId: config.userPoolId, userIdForSrp: p.USER_ID_FOR_SRP, password, srpB: p.SRP_B, salt: p.SALT, secretBlock: p.SECRET_BLOCK, now: new Date() });
  const answer = await cognitoRequest<AuthResponse>(config, "RespondToAuthChallenge", { ChallengeName: "PASSWORD_VERIFIER", ClientId: config.clientId, ChallengeResponses: responses });
  if (answer.AuthenticationResult) return { kind: "signed-in", tokens: toTokens(answer.AuthenticationResult) };
  if (answer.ChallengeName === "NEW_PASSWORD_REQUIRED" && answer.Session) return { kind: "new-password-required", session: answer.Session, username: p.USER_ID_FOR_SRP };
  throw new Error(`This account needs a sign-in step the app does not support yet (${answer.ChallengeName ?? "unknown"}).`);
}

/** First sign-in of an admin-created user: Cognito asks for a permanent password. */
export async function completeNewPassword(config: CognitoConfig, username: string, session: string, newPassword: string): Promise<Tokens> {
  const answer = await cognitoRequest<AuthResponse>(config, "RespondToAuthChallenge", {
    ChallengeName: "NEW_PASSWORD_REQUIRED",
    ClientId: config.clientId,
    Session: session,
    ChallengeResponses: { USERNAME: username, NEW_PASSWORD: newPassword },
  });
  if (!answer.AuthenticationResult) throw new Error(`Unexpected sign-in step: ${answer.ChallengeName ?? "none"}.`);
  return toTokens(answer.AuthenticationResult);
}

export async function refreshTokens(config: CognitoConfig, refreshToken: string): Promise<Tokens> {
  const answer = await cognitoRequest<AuthResponse>(config, "InitiateAuth", {
    AuthFlow: "REFRESH_TOKEN_AUTH",
    ClientId: config.clientId,
    AuthParameters: { REFRESH_TOKEN: refreshToken },
  });
  if (!answer.AuthenticationResult) throw new Error("Your session expired. Sign in again.");
  return toTokens(answer.AuthenticationResult, refreshToken);
}

/** Reads the (already verified by API Gateway) claims for display only. Never used for access decisions. */
export function tokenClaims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(base64ToBytes(part.padEnd(Math.ceil(part.length / 4) * 4, "="))));
  } catch {
    return {};
  }
}
