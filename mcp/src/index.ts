import { CORS_HEADERS, handleMcpPost, healthPayload } from "./protocol";

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function emptyResponse(status: number) {
  return new Response(null, { status, headers: { ...CORS_HEADERS } });
}

function textResponse(text: string, status = 200) {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return emptyResponse(204);
    }

    // Health / discovery
    if (
      (path === "/" || path === "/health" || path === "/mcp/health") &&
      request.method === "GET"
    ) {
      return jsonResponse(healthPayload());
    }

    // MCP Streamable HTTP endpoint
    if (path === "/mcp") {
      if (request.method === "GET") {
        // Stateless server: GET returns discovery info (SSE stream not required)
        return jsonResponse({
          ...healthPayload(),
          transport: "streamable-http",
          note: "POST JSON-RPC 2.0 messages to this endpoint (initialize, tools/list, tools/call).",
        });
      }

      if (request.method === "DELETE") {
        // No session state — acknowledge client cleanup
        return emptyResponse(200);
      }

      if (request.method === "POST") {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Parse error" },
            },
            400
          );
        }

        const result = await handleMcpPost(body);
        if (result.body === null) return emptyResponse(result.status);
        return jsonResponse(result.body, result.status);
      }

      return textResponse("Method Not Allowed", 405);
    }

    return jsonResponse(
      {
        error: "Not Found",
        hint: "Use POST /mcp for MCP JSON-RPC, or GET /health for status.",
        health: healthPayload(),
      },
      404
    );
  },
};
