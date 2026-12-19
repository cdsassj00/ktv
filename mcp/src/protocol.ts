import { getCorpus } from "./corpus";
import { callTool, listTools } from "./tools";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
  name: "opencabinet-mcp",
  version: "1.0.0",
  title: "열린국무회의 MCP",
};

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
}

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: { code: number; message: string; data?: unknown };
}

function success(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

function error(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): JsonRpcError {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

function isNotification(msg: JsonRpcRequest): boolean {
  return msg.id === undefined;
}

export async function handleJsonRpcMessage(
  msg: JsonRpcRequest
): Promise<JsonRpcSuccess | JsonRpcError | null> {
  const method = msg.method;
  if (!method) {
    if (isNotification(msg)) return null;
    return error(msg.id ?? null, -32600, "Invalid Request: missing method");
  }

  // notifications — no response body
  if (method.startsWith("notifications/")) {
    return null;
  }

  const id = msg.id ?? null;

  switch (method) {
    case "initialize": {
      const params = (msg.params ?? {}) as {
        protocolVersion?: string;
        clientInfo?: { name?: string; version?: string };
      };
      return success(id, {
        protocolVersion: params.protocolVersion ?? PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: SERVER_INFO,
        instructions:
          "열린국무회의(OpenCabinet) 원격 MCP 서버입니다. list_meetings, search_meetings, search_directives, get_meeting_detail, search_by_speaker 도구로 국무회의·국민업무보고 아카이브를 검색하세요.",
      });
    }
    case "ping":
      return success(id, {});
    case "tools/list":
      return success(id, { tools: listTools() });
    case "tools/call": {
      const params = (msg.params ?? {}) as {
        name?: string;
        arguments?: Record<string, unknown>;
      };
      if (!params.name) {
        return error(id, -32602, "Invalid params: name is required");
      }
      const result = callTool(params.name, params.arguments);
      if (!result.ok) {
        return success(id, {
          content: [{ type: "text", text: result.error }],
          isError: true,
        });
      }
      return success(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify(result.data, null, 2),
          },
        ],
        structuredContent: result.data,
      });
    }
    case "resources/list":
      return success(id, { resources: [] });
    case "prompts/list":
      return success(id, { prompts: [] });
    default:
      return error(id, -32601, `Method not found: ${method}`);
  }
}

export async function handleMcpPost(body: unknown): Promise<{
  status: number;
  body: unknown | null;
}> {
  // batch
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return {
        status: 400,
        body: error(null, -32600, "Invalid Request: empty batch"),
      };
    }
    const responses: (JsonRpcSuccess | JsonRpcError)[] = [];
    for (const item of body) {
      const res = await handleJsonRpcMessage(item as JsonRpcRequest);
      if (res) responses.push(res);
    }
    if (responses.length === 0) return { status: 202, body: null };
    return { status: 200, body: responses };
  }

  if (!body || typeof body !== "object") {
    return {
      status: 400,
      body: error(null, -32600, "Invalid Request: expected JSON object"),
    };
  }

  const res = await handleJsonRpcMessage(body as JsonRpcRequest);
  if (!res) return { status: 202, body: null };
  return { status: 200, body: res };
}

export function healthPayload() {
  const corpus = getCorpus();
  return {
    ok: true,
    service: SERVER_INFO.name,
    version: SERVER_INFO.version,
    title: SERVER_INFO.title,
    protocolVersion: PROTOCOL_VERSION,
    endpoint: "/mcp",
    meetingCount: corpus.meetingCount,
    speakerCount: Object.keys(corpus.speakers).length,
    corpusGeneratedAt: corpus.generatedAt,
    tools: listTools().map((t) => t.name),
  };
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};
