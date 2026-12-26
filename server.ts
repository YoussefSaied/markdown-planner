// Serve only build artifacts and the planner API, on the same origin.
import { createServer, type IncomingMessage } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { extname } from "node:path";
import { env } from "node:process";

const demo = process.argv.includes("--demo");
const port = Number(env.PORT || 4175);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
const local = "http://127.0.0.1:" + port;
const origin = demo ? local : env.PLANNER_ORIGIN || local;
env.PLANNER_ORIGIN = origin;

if (demo) {
  // Ephemeral credentials for this process only. Ignore any real settings.
  delete env.PLANNER_REPO;
  env.PLANNER_GITHUB_TOKEN = "demo";
  env.PLANNER_SESSION_KEY = randomBytes(32).toString("hex");
  const password = randomBytes(12).toString("base64url");
  env.PLANNER_PASSWORD_HASH = createHash("sha256").update(password).digest("hex");
  console.log("Temporary demo password:", password);
} else {
  if (new URL(origin).origin !== origin || (origin !== local && !origin.startsWith("https://"))) {
    throw new Error("Set PLANNER_ORIGIN to your HTTPS origin without a trailing slash");
  }
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(env.PLANNER_REPO ?? "") ||
      !env.PLANNER_GITHUB_TOKEN || !(await import("./lib/planner-access.ts")).passwordConfigured()) {
    throw new Error("Missing planner settings. See README.md.");
  }
  await (await import("./lib/planner-github.ts")).requirePrivateRepo(env.PLANNER_GITHUB_TOKEN);
}

type Handler = (req: Request) => Promise<Response> | Response;
type Route = { GET?: Handler; POST?: Handler };
const routes = new Map<string, Route>([
  ["/api/planner", await import("./app/api/planner/route.ts")],
  ["/api/session", await import("./app/api/session/route.ts")],
  ["/api/gym", await import("./app/api/gym/route.ts")],
  ["/api/gym-visits", await import("./app/api/gym-visits/route.ts")],
  ["/api/counter", await import("./app/api/counter/route.ts")],
]);

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".png": "image/png", ".webmanifest": "application/manifest+json",
};

async function serve(req: IncomingMessage): Promise<Response> {
  const path = new URL(req.url || "/", origin).pathname;
  const route = routes.get(path);
  if (route) {
    const { method } = req;
    if (method !== "POST" && method !== "GET") return new Response(null, { status: 405 });
    const handler = route[method];
    if (!handler) return new Response(null, { status: 405 });
    const parts: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024) return new Response(null, { status: 413 });
      parts.push(chunk);
    }
    const headers = new Headers();
    for (const key of ["authorization", "origin", "content-type"]) {
      const value = req.headers[key];
      if (typeof value === "string") headers.set(key, value);
    }
    return handler(new Request(origin + path, {
      method, headers, body: method === "POST" ? Buffer.concat(parts).toString("utf8") : undefined,
    }));
  }

  const file = path === "/" ? "/index.html" : path;
  if (req.method !== "GET" || !/^\/(?:assets\/)?[a-zA-Z0-9_-]+\.[a-z]+$/.test(file) || !mime[extname(file)]) {
    return new Response(null, { status: 404 });
  }
  try {
    const data = await readFile(new URL("./dist" + file, import.meta.url));
    return new Response(new Uint8Array(data), { headers: { "Content-Type": mime[extname(file)] } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

createServer(async (req, res) => {
  try {
    const response = await serve(req);
    res.writeHead(response.status, {
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
      ...Object.fromEntries(response.headers),
    });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, "127.0.0.1", () => console.log("Planner listening on", local));
