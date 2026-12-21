import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { env } from "@/lib/env";

export class McpAuthError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function mcpConfig() {
  const { MCP_OAUTH_ISSUER: issuer, MCP_OAUTH_AUDIENCE: audience, MCP_OWNER_SUB: owner } = env;
  if (!issuer || !audience || !owner) throw new McpAuthError(503, "MCP OAuth is not configured.");
  for (const value of [issuer, audience, env.NEXT_PUBLIC_APP_URL]) {
    let url: URL;
    try { url = new URL(value); } catch { throw new McpAuthError(503, "Invalid OAuth configuration."); }
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
      throw new McpAuthError(503, "OAuth requires HTTPS URLs.");
    }
  }
  const resource = new URL("/api/mcp", env.NEXT_PUBLIC_APP_URL).href;
  if (audience !== resource) throw new McpAuthError(503, "OAuth audience must equal the MCP resource URL.");
  return { issuer, audience, owner, resource };
}

type Jwk = { kid?: string; kty?: string; alg?: string; use?: string; [key: string]: unknown };
let cached: { issuer: string; keys: Jwk[]; expires: number } | undefined;

async function getKeys(issuer: string, refresh = false): Promise<Jwk[]> {
  if (!refresh && cached?.issuer === issuer && cached.expires > Date.now()) return cached.keys;
  const base = issuer.replace(/\/$/, "");
  const response = await fetch(base + "/.well-known/openid-configuration", {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new McpAuthError(503, "OAuth discovery unavailable.");
  const discovery = await response.json() as { issuer?: string; jwks_uri?: string };
  if (discovery.issuer !== issuer || !discovery.jwks_uri ||
      new URL(discovery.jwks_uri).origin !== new URL(issuer).origin ||
      new URL(discovery.jwks_uri).protocol !== "https:") {
    throw new McpAuthError(503, "Invalid OAuth discovery document.");
  }
  const jwks = await fetch(discovery.jwks_uri, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!jwks.ok) throw new McpAuthError(503, "OAuth keys unavailable.");
  const data = await jwks.json() as { keys?: Jwk[] };
  if (!Array.isArray(data.keys)) throw new McpAuthError(503, "Invalid OAuth keys.");
  cached = { issuer, keys: data.keys, expires: Date.now() + 300000 };
  return data.keys;
}

export async function authenticate(header: string | null): Promise<Set<string>> {
  const config = mcpConfig();
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header ?? "");
  if (!match || match[1].length > 16000) throw new McpAuthError(401, "Bearer access token required.");
  const [h, p, s] = match[1].split(".");
  let head: { alg?: string; kid?: string; crit?: unknown };
  let claims: { iss?: string; aud?: string | string[]; sub?: string; exp?: number; nbf?: number; scope?: string };
  try {
    head = JSON.parse(Buffer.from(h, "base64url").toString());
    claims = JSON.parse(Buffer.from(p, "base64url").toString());
  } catch { throw new McpAuthError(401, "Invalid token."); }
  if (head.alg !== "RS256" || !head.kid || head.crit) throw new McpAuthError(401, "Unsupported token.");
  const keys = await getKeys(config.issuer);
  const key = keys.find(k => k.kid === head.kid && k.kty === "RSA" &&
    (!k.alg || k.alg === "RS256") && (!k.use || k.use === "sig"));
  if (!key) throw new McpAuthError(401, "Unknown token key.");
  try {
    if (!verify("RSA-SHA256", Buffer.from(h + "." + p), createPublicKey({ key: key as JsonWebKey, format: "jwk" }), Buffer.from(s, "base64url"))) {
      throw new Error("signature");
    }
  } catch { throw new McpAuthError(401, "Invalid token signature."); }
  const now = Date.now() / 1000;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== config.issuer || !audiences.includes(config.audience) ||
      typeof claims.exp !== "number" || claims.exp <= now ||
      (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now)) ||
      typeof claims.sub !== "string") throw new McpAuthError(401, "Invalid token claims.");
  if (claims.sub !== config.owner) throw new McpAuthError(403, "This account cannot access the shop.");
  return new Set(typeof claims.scope === "string" ? claims.scope.split(/\s+/) : []);
}

export function requireScope(scopes: Set<string>, scope: string) {
  if (!scopes.has(scope)) throw new McpAuthError(403, "Required permission is missing.");
}
