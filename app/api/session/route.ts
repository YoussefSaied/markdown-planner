import { allowedOrigin, correctPassword, createSession, passwordConfigured, preflight, reply } from "../../../lib/planner-access.ts";

export const OPTIONS = preflight;

export async function POST(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to sign in." }, 403);
  if (!passwordConfigured()) return reply(request, { error: "Planner sign-in is unavailable." }, 503);
  const body = await request.json().catch(() => null) as { password?: unknown } | null;
  if (typeof body?.password !== "string" || body.password.length > 128 || !await correctPassword(body.password.trim())) {
    return reply(request, { error: "That password didn’t match." }, 401);
  }
  return reply(request, { token: await createSession() });
}
