import { NextResponse } from "next/server";
import { mcpConfig } from "@/lib/mcp/auth";

export async function GET() {
  try {
    const { resource, issuer } = mcpConfig();
    return NextResponse.json({ resource, authorization_servers: [issuer],
      scopes_supported: ["etsy:read", "etsy:write"], bearer_methods_supported: ["header"] });
  } catch { return NextResponse.json({ error: "MCP OAuth is not configured." }, { status: 503 }); }
}
