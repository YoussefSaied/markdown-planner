import { env } from "node:process";

const plannerOrigin = env.PLANNER_ORIGIN;
const encoder = new TextEncoder();

function hexBytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function hexString(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function allowedOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  return !!plannerOrigin && (origin === plannerOrigin || (request.method === "GET" && !origin));
}

function responseHeaders(request: Request): Headers {
  const headers = new Headers({ "Cache-Control": "private, no-store", Vary: "Origin" });
  if (plannerOrigin && allowedOrigin(request)) headers.set("Access-Control-Allow-Origin", plannerOrigin);
  return headers;
}

export function reply(request: Request, data: unknown, status = 200) {
  return Response.json(data, { status, headers: responseHeaders(request) });
}

export function preflight(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to connect." }, 403);
  const headers = responseHeaders(request);
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Access-Control-Max-Age", "600");
  return new Response(null, { status: 204, headers });
}

export function passwordConfigured(): boolean {
  return /^[a-f0-9]{64}$/.test(env.PLANNER_PASSWORD_HASH ?? "") && /^[a-f0-9]{64}$/.test(env.PLANNER_SESSION_KEY ?? "");
}

export async function correctPassword(password: string) {
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(password)));
  const expected = hexBytes(env.PLANNER_PASSWORD_HASH!);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

async function sessionKey() {
  return crypto.subtle.importKey("raw", hexBytes(env.PLANNER_SESSION_KEY!), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function sessionMessage(nonce: string) {
  // Rotating the password invalidates sessions signed with the old hash.
  return encoder.encode(`planner-session-v1:${env.PLANNER_PASSWORD_HASH}:${nonce}`);
}

export async function createSession() {
  const nonce = hexString(crypto.getRandomValues(new Uint8Array(24)));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await sessionKey(), sessionMessage(nonce)));
  return `${nonce}.${hexString(signature)}`;
}

export async function hasSession(request: Request) {
  if (!passwordConfigured()) return false;
  const token = /^Bearer ([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
  return token ? crypto.subtle.verify("HMAC", await sessionKey(), hexBytes(token[2]), sessionMessage(token[1])) : false;
}
