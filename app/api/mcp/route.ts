import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, McpAuthError, mcpConfig, requireScope } from "@/lib/mcp/auth";
import * as listings from "@/lib/mcp/listings";
import { ListingAccessError } from "@/lib/services/listing-access";
import { ApiError } from "@/lib/retry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false });
const id = { type: "string", pattern: "^[1-9][0-9]{0,17}$" };
const string = (maxLength: number) => ({ type: "string", maxLength });
const changes = object({
  title: { ...string(140), minLength: 1 },
  description: { ...string(100000), minLength: 1 },
  tags: { type: "array", maxItems: 13, items: { ...string(20), minLength: 1 } },
});
const definitions = [
  { name: "etsy_list_listings", description: "List active listings for the configured shop, 50 per page.",
    schema: object({ offset: { type: "integer", minimum: 0, maximum: 10000 } }), scope: "etsy:read", run: listings.list },
  { name: "etsy_get_listing", description: "Read a shop listing and its photo IDs and ranks.",
    schema: object({ listingId: id }, ["listingId"]), scope: "etsy:read", run: listings.read },
  { name: "etsy_update_listing", description: "Update the specified listing title, description or tags on Etsy. Obtain the user's instruction before writing.",
    schema: object({ listingId: id, changes }, ["listingId", "changes"]), scope: "etsy:write", run: listings.update },
  { name: "etsy_upload_photo", description: "Add one JPEG or PNG photo, up to 3 MB, to the specified listing. Existing photos are retained. Verify the product and image before upload.",
    schema: object({ listingId: id, filename: string(100), mimeType: { type: "string", enum: ["image/jpeg", "image/png"] },
      rank: { type: "integer", minimum: 1, maximum: 20 }, base64: { type: "string", maxLength: 4000000 } }, ["listingId", "filename", "mimeType", "base64"]),
    scope: "etsy:write", run: listings.upload },
  { name: "etsy_move_photo", description: "Move an existing photo to a display rank without overwriting another photo. Rank 1 is the cover. Verify the returned result before continuing.",
    schema: object({ listingId: id, imageId: { type: "integer", minimum: 1 }, rank: { type: "integer", minimum: 1, maximum: 20 } },
      ["listingId", "imageId", "rank"]), scope: "etsy:write", run: listings.move },
  { name: "etsy_complete_listing", description: "Verify expected photo IDs in their leading display order and active status, then email the configured owner. Set activate only with explicit authorization to publish a draft, which may incur Etsy fees. Use a stable completionKey for retries.",
    schema: object({ listingId: id, imageIds: { type: "array", minItems: 1, maxItems: 20, items: { type: "integer", minimum: 1 } },
      completionKey: { type: "string", pattern: "^[a-zA-Z0-9_-]+$", maxLength: 100 }, activate: { type: "boolean" } },
      ["listingId", "imageIds", "completionKey"]), scope: "etsy:write", run: listings.complete },
];

function reply(id: unknown, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result }, { headers: { "Cache-Control": "no-store" } });
}
function rpcError(id: unknown, code: number, message: string) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { headers: { "Cache-Control": "no-store" } });
}
function safeMessage(error: unknown) {
  if (error instanceof ListingAccessError || error instanceof McpAuthError) return error.message;
  if (error instanceof z.ZodError) return "Invalid tool arguments.";
  if (error instanceof ApiError) return `Etsy request failed (${error.status}). Check Etsy before retrying.`;
  return "Request unconfirmed. Inspect the listing before retrying.";
}
async function limitedBody(req: NextRequest) {
  const max = 4200000;
  if (Number(req.headers.get("content-length") ?? 0) > max) throw new Error("size");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); throw new Error("size"); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get("origin");
    if (origin && !["https://chatgpt.com", new URL(process.env.NEXT_PUBLIC_APP_URL!).origin].includes(origin)) {
      return new NextResponse(null, { status: 403 });
    }
    const scopes = await authenticate(req.headers.get("authorization"));
    let body: unknown;
    try { body = await limitedBody(req); } catch { return rpcError(null, -32700, "Invalid or oversized JSON."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return rpcError(null, -32600, "Invalid request.");
    const msg = body as { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" ||
        (msg.id !== undefined && typeof msg.id !== "string" && typeof msg.id !== "number")) return rpcError(null, -32600, "Invalid request.");
    if (msg.id === undefined) return new NextResponse(null, { status: 202 });
    if (msg.method === "initialize") {
      const supported = ["2025-11-25", "2025-06-18", "2025-03-26"];
      const requested = String(msg.params?.protocolVersion ?? "");
      return reply(msg.id, { protocolVersion: supported.includes(requested) ? requested : "2025-06-18",
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: "THMWorks Etsy", version: "1.0.0" } });
    }
    if (msg.method === "ping") return reply(msg.id, {});
    if (msg.method === "tools/list") {
      requireScope(scopes, "etsy:read");
      return reply(msg.id, { tools: definitions.filter(t => scopes.has(t.scope)).map(t => ({
        name: t.name, description: t.description, inputSchema: t.schema,
        securitySchemes: [{ type: "oauth2", scopes: t.scope === "etsy:write" ? ["etsy:read", "etsy:write"] : ["etsy:read"] }],
        annotations: { readOnlyHint: t.scope === "etsy:read", destructiveHint: t.scope === "etsy:write",
          openWorldHint: true, idempotentHint: t.scope === "etsy:read" },
      })) });
    }
    if (msg.method === "tools/call") {
      const tool = definitions.find(t => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, "Unknown tool.");
      try {
        requireScope(scopes, tool.scope);
        const result = await tool.run(msg.params?.arguments ?? {});
        return reply(msg.id, { content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (error) {
        return reply(msg.id, { isError: true, content: [{ type: "text", text: safeMessage(error) }] });
      }
    }
    return rpcError(msg.id, -32601, "Method not found.");
  } catch (error) {
    const status = error instanceof McpAuthError ? error.status : 503;
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (status === 401) {
      const metadata = new URL("/.well-known/oauth-protected-resource/api/mcp", process.env.NEXT_PUBLIC_APP_URL).href;
      headers["WWW-Authenticate"] = `Bearer resource_metadata="${metadata}", scope="etsy:read etsy:write"`;
    }
    return NextResponse.json({ error: safeMessage(error) }, { status, headers });
  }
}

// Stateless streamable HTTP has no server-initiated event stream or sessions.
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
