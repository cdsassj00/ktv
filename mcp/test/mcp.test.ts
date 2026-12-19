/**
 * 열린국무회의 MCP — 프로토콜·툴 자동화 검증
 * 실행: npm run test:mcp
 */
import assert from "node:assert/strict";
import { getCorpus, getMeetings } from "../src/corpus";
import worker from "../src/index";
import { handleMcpPost, healthPayload } from "../src/protocol";
import { callTool, listTools } from "../src/tools";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`  ✗ ${name}`);
      console.error(err);
    }
  })();
}

async function rpc(method: string, params?: unknown, id: number | string = 1) {
  const result = await handleMcpPost({
    jsonrpc: "2.0",
    id,
    method,
    params,
  });
  assert.equal(result.status, 200);
  assert.ok(result.body && typeof result.body === "object");
  const body = result.body as {
    result?: unknown;
    error?: { message: string };
  };
  assert.equal(body.error, undefined, body.error?.message);
  return body.result;
}

async function callViaHttp(method: string, params?: unknown) {
  const res = await worker.fetch(
    new Request("https://opencabinet-mcp.test/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  assert.ok(res.ok, `HTTP ${res.status}`);
  const body = (await res.json()) as { result?: unknown; error?: unknown };
  assert.equal(body.error, undefined);
  return body.result;
}

async function main() {
  console.log("OpenCabinet MCP tests\n");

  await test("corpus includes all meetings and speakers", () => {
    const corpus = getCorpus();
    assert.ok(corpus.meetingCount >= 60, `expected >=60 meetings, got ${corpus.meetingCount}`);
    assert.equal(getMeetings().length, corpus.meetingCount);
    assert.ok(Object.keys(corpus.speakers).length >= 20);
    assert.ok(getMeetings().some((m) => m.type === "cabinet"));
    assert.ok(getMeetings().some((m) => m.type === "briefing"));
  });

  await test("health payload", () => {
    const h = healthPayload();
    assert.equal(h.ok, true);
    assert.equal(h.endpoint, "/mcp");
    assert.equal(h.tools.length, 5);
  });

  await test("initialize", async () => {
    const result = (await rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    })) as {
      protocolVersion: string;
      serverInfo: { name: string };
      capabilities: { tools?: unknown };
    };
    assert.ok(result.protocolVersion);
    assert.equal(result.serverInfo.name, "opencabinet-mcp");
    assert.ok(result.capabilities.tools);
  });

  await test("notifications/initialized returns 202", async () => {
    const result = await handleMcpPost({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    assert.equal(result.status, 202);
    assert.equal(result.body, null);
  });

  await test("tools/list has 5 tools", async () => {
    const result = (await rpc("tools/list")) as { tools: { name: string }[] };
    const names = result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "get_meeting_detail",
      "list_meetings",
      "search_by_speaker",
      "search_directives",
      "search_meetings",
    ]);
    assert.equal(listTools().length, 5);
  });

  await test("list_meetings — latest and type filter", () => {
    const all = callTool("list_meetings", { limit: 5 });
    assert.equal(all.ok, true);
    if (!all.ok) return;
    const data = all.data as {
      total: number;
      meetings: { date: string; type: string; id: string }[];
    };
    assert.ok(data.total >= 60);
    assert.ok(data.meetings.length <= 5);
    assert.ok(data.meetings[0].date >= data.meetings[data.meetings.length - 1].date);

    const cabinets = callTool("list_meetings", { type: "국무회의", limit: 100 });
    assert.equal(cabinets.ok, true);
    if (!cabinets.ok) return;
    const cdata = cabinets.data as { meetings: { type: string }[]; total: number };
    assert.ok(cdata.total >= 50);
    assert.ok(cdata.meetings.every((m) => m.type === "cabinet"));
  });

  await test("search_meetings — Korean keyword + ministry", () => {
    const ai = callTool("search_meetings", { query: "AI", limit: 10 });
    assert.equal(ai.ok, true);
    if (!ai.ok) return;
    const aiData = ai.data as { total: number; hits: { text: string; kind: string }[] };
    assert.ok(aiData.total > 0, "AI keyword should match");
    assert.ok(aiData.hits.length > 0);

    const ministry = callTool("search_meetings", {
      query: "AI",
      ministry: "과기정통부",
      limit: 10,
    });
    assert.equal(ministry.ok, true);
    if (!ministry.ok) return;
    const mdata = ministry.data as {
      total: number;
      hits: { speakerName?: string; speakerId?: string }[];
    };
    assert.ok(mdata.total > 0, "과기정통부 alias should match msit speakers");
    assert.ok(
      mdata.hits.some((h) => h.speakerId === "msit-minister"),
      "hits should include msit-minister"
    );
  });

  await test("search_directives — keyword and status", () => {
    const r = callTool("search_directives", { query: "AI", limit: 10 });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const data = r.data as {
      total: number;
      items: { directive: { content: string; status: string; followUps: unknown[] } }[];
    };
    assert.ok(data.total > 0, "directive AI search should match");
    assert.ok(data.items[0].directive.content.length > 0);

    const reported = callTool("search_directives", {
      status: "reported",
      limit: 5,
    });
    assert.equal(reported.ok, true);
  });

  await test("get_meeting_detail", () => {
    const latest = getMeetings()[0];
    const r = callTool("get_meeting_detail", { meetingId: latest.id });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const data = r.data as {
      id: string;
      summary: { oneLine: string; agenda: unknown[] };
      directives: unknown[];
      exchanges: unknown[];
    };
    assert.equal(data.id, latest.id);
    assert.ok(data.summary.oneLine.length > 0);
    assert.ok(Array.isArray(data.directives));
    assert.ok(Array.isArray(data.exchanges));
  });

  await test("search_by_speaker — president", () => {
    const r = callTool("search_by_speaker", {
      speaker: "대통령",
      limit: 10,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const data = r.data as {
      matchedSpeakers: { id: string }[];
      total: number;
      items: { speakerId: string; text: string }[];
    };
    assert.ok(data.matchedSpeakers.some((s) => s.id === "president"));
    assert.ok(data.total > 0);
    assert.ok(data.items.length > 0);
  });

  await test("HTTP CORS preflight + /mcp GET + tools/call", async () => {
    const opt = await worker.fetch(
      new Request("https://opencabinet-mcp.test/mcp", { method: "OPTIONS" })
    );
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get("Access-Control-Allow-Origin"), "*");

    const health = await worker.fetch(
      new Request("https://opencabinet-mcp.test/health")
    );
    assert.equal(health.status, 200);
    const healthJson = (await health.json()) as { ok: boolean; meetingCount: number };
    assert.equal(healthJson.ok, true);
    assert.ok(healthJson.meetingCount >= 60);

    const listResult = (await callViaHttp("tools/call", {
      name: "list_meetings",
      arguments: { type: "briefing", limit: 3 },
    })) as {
      content: { type: string; text: string }[];
    };
    assert.ok(listResult.content?.[0]?.text);
    const parsed = JSON.parse(listResult.content[0].text) as {
      meetings: { type: string }[];
    };
    assert.ok(parsed.meetings.every((m) => m.type === "briefing"));
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
