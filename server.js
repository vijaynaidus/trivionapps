import { createServer } from "node:http";
import { Readable } from "node:stream";
import { createHmac, timingSafeEqual } from "node:crypto";
import handler from "./dist/server/index.js";
import { openAnalyticsStore, clientIp, locate } from "./analytics-store.js";

const port = Number(process.env.PORT || 3000);
// The owner id the site's worker code accepts for /admin (not a secret).
const OWNER_USER_ID = "e0a60777-62c2-4914-b241-31f9d52267c7";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const COOKIE = "trv_owner";
const COOKIE_DAYS = 30;

const store = await openAnalyticsStore();
const env = { DB: store.DB };
console.log(`analytics storage: ${store.persistence}`);

// ---- owner sign-in -------------------------------------------------------
const sign = (value) => createHmac("sha256", `trivion-owner:${ADMIN_PASSWORD}`).update(value).digest("base64url");
function makeToken() {
  const expires = String(Date.now() + COOKIE_DAYS * 86400000);
  return `${expires}.${sign(expires)}`;
}
function validToken(token) {
  if (!ADMIN_PASSWORD || !token) return false;
  const [expires, mac] = token.split(".");
  if (!expires || !mac || Number(expires) < Date.now()) return false;
  const expected = Buffer.from(sign(expires));
  const given = Buffer.from(mac);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
function cookieValue(header, name) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}
function passwordMatches(given) {
  if (!ADMIN_PASSWORD) return false;
  const a = createHmac("sha256", "cmp").update(String(given)).digest();
  const b = createHmac("sha256", "cmp").update(ADMIN_PASSWORD).digest();
  return timingSafeEqual(a, b);
}
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const recent = (attempts.get(ip) || []).filter((time) => now - time < 15 * 60000);
  attempts.set(ip, recent);
  return recent.length >= 8;
}

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} | Trivion Apps</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at 80% 0%,rgba(37,99,235,.25),transparent 40%),#07111f;color:#f7fbff;font-family:"Segoe UI",system-ui,sans-serif}
.card{width:min(440px,100%);padding:36px;border:1px solid rgba(148,190,230,.18);border-radius:24px;background:#0e1b2f;box-shadow:0 30px 90px rgba(0,0,0,.4)}
.eyebrow{color:#67e8f9;font-size:.75rem;font-weight:800;letter-spacing:.18em;text-transform:uppercase}h1{margin:10px 0 8px;font-size:2rem;letter-spacing:-.04em}p{color:#9eb2c9;line-height:1.6}
input{width:100%;margin:14px 0;padding:14px 16px;border-radius:14px;border:1px solid rgba(148,190,230,.25);background:#0a1628;color:#fff;font:inherit}
button{width:100%;padding:14px;border:0;border-radius:999px;background:linear-gradient(135deg,#67e8f9,#6ee7b7);color:#06121f;font-weight:800;font-size:1rem;cursor:pointer}.err{color:#fca5a5}</style></head><body><main class="card">${body}</main></body></html>`;

function loginPage(message = "") {
  if (!ADMIN_PASSWORD) {
    return page("Owner sign in", `<div class="eyebrow">Setup needed</div><h1>Owner login is off.</h1><p>Add an <b>ADMIN_PASSWORD</b> environment variable to this service on Render, then reload this page.</p>`);
  }
  return page("Owner sign in", `<div class="eyebrow">Owner report</div><h1>Private analytics.</h1><p>Enter the owner password to see visitors, clicks and enquiries.</p>${message ? `<p class="err">${message}</p>` : ""}<form method="post" action="/admin/login"><input type="password" name="password" autocomplete="current-password" placeholder="Owner password" required autofocus><button type="submit">Sign in</button></form>`);
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers });
  response.end(body);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error("Body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (request, response) => {
  try {
    const protocol = request.headers["x-forwarded-proto"] || "http";
    const host = request.headers.host || `localhost:${port}`;
    const url = new URL(request.url || "/", `${protocol}://${host}`);
    const ip = clientIp(request.headers);

    if (url.pathname === "/admin/login" || url.pathname === "/signin-with-chatgpt") {
      if (request.method === "POST") {
        if (tooManyAttempts(ip)) return send(response, 429, loginPage("Too many attempts. Try again in 15 minutes."));
        const form = new URLSearchParams((await readBody(request)).toString("utf8"));
        if (!passwordMatches(form.get("password") || "")) {
          attempts.get(ip)?.push(Date.now()) ?? attempts.set(ip, [Date.now()]);
          return send(response, 401, loginPage("That password is not right."));
        }
        const secure = protocol === "https" ? "; Secure" : "";
        return send(response, 303, "", {
          location: "/admin",
          "set-cookie": `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secure}`,
        });
      }
      return send(response, 200, loginPage());
    }
    if (url.pathname === "/admin/logout" || url.pathname === "/signout-with-chatgpt") {
      return send(response, 303, "", { location: "/", "set-cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
    }

    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      // Never trust identity headers sent by a browser.
      if (value === undefined || name.startsWith("oai-")) continue;
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    if (validToken(cookieValue(request.headers.cookie, COOKIE))) {
      headers.set("oai-authenticated-user-id", OWNER_USER_ID);
    }

    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readBody(request);
    const workerRequest = new Request(url, { method: request.method, headers, body });
    if (request.method === "POST" && url.pathname === "/api/analytics") {
      // Approximate place for the visit; the IP address itself is not stored.
      Object.defineProperty(workerRequest, "cf", { value: await locate(ip) });
    }

    const result = await handler.fetch(workerRequest, env, {
      waitUntil: (promise) => promise.catch((error) => console.error(error)),
    });

    response.writeHead(result.status, Object.fromEntries(result.headers));
    if (result.body) Readable.fromWeb(result.body).pipe(response);
    else response.end();
  } catch (error) {
    console.error(error);
    if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    response.end("Internal Server Error");
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Server listening on port ${port}`);
});

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: saving analytics before exit`);
  server.close();
  const force = setTimeout(() => process.exit(0), 8000);
  try { await store.close(); } catch (error) { console.error(error); }
  clearTimeout(force);
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
