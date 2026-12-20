import { getCorpus } from "./corpus";
import {
  filterMeetings,
  getMeetingDetail,
  meetingListItem,
  searchBySpeaker,
  searchDirectives,
  searchMeetingThreads,
} from "./search";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export const TOOLS: ToolDefinition[] = [
  {
    name: "list_meetings",
    description:
      "열린국무회의 아카이브에서 국무회의·국민업무보고 목록을 최신순으로 조회합니다. 유형(cabinet/briefing)과 기간(since/until)으로 필터할 수 있습니다.",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description:
            "회의 유형 필터. cabinet|국무회의, briefing|국민업무보고, other|기타. 생략 시 전체.",
        },
        since: {
          type: "string",
          description: "시작일(포함) YYYY-MM-DD",
        },
        until: {
          type: "string",
          description: "종료일(포함) YYYY-MM-DD",
        },
        limit: {
          type: "number",
          description: "반환 개수 (기본 20, 최대 100)",
        },
        offset: {
          type: "number",
          description: "페이지 오프셋 (기본 0)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_meetings",
    description:
      "키워드·부처·안건으로 국무회의 발언 스레드·안건·AI/데이터 정책 발언을 검색합니다. 타임스탬프와 영상 딥링크를 포함합니다.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "검색 키워드 (예: AI 기본법, 개인정보, 부동산)",
        },
        ministry: {
          type: "string",
          description: "부처/발언자 필터 (예: 과기정통부, 재정경제부, 대통령)",
        },
        agenda: {
          type: "string",
          description: "안건·주제 키워드 필터",
        },
        type: {
          type: "string",
          description: "회의 유형: cabinet|briefing|other",
        },
        since: { type: "string", description: "시작일 YYYY-MM-DD" },
        until: { type: "string", description: "종료일 YYYY-MM-DD" },
        limit: { type: "number", description: "반환 개수 (기본 15, 최대 50)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_directives",
    description:
      "대통령·총리 지시사항과 후속 이행(followUps)을 검색합니다. 부처·상태·태그·기간으로 필터할 수 있습니다.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "지시 내용 키워드",
        },
        ministry: {
          type: "string",
          description: "수명/관련 부처·인물 (예: 행정안전부, 과기정통부)",
        },
        status: {
          type: "string",
          description: "지시 상태: issued | in_progress | reported",
        },
        tag: {
          type: "string",
          description: "지시 태그 부분일치",
        },
        since: { type: "string", description: "시작일 YYYY-MM-DD" },
        until: { type: "string", description: "종료일 YYYY-MM-DD" },
        limit: { type: "number", description: "반환 개수 (기본 20, 최대 50)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_meeting_detail",
    description:
      "특정 회의의 상세 요약·안건·지시사항·발언 스레드·AI/데이터 정책 발언을 조회합니다. meetingId는 list_meetings 또는 검색 결과의 id입니다.",
    inputSchema: {
      type: "object",
      properties: {
        meetingId: {
          type: "string",
          description: "회의 ID (예: 2026-12-15-cabinet-yGvi-K)",
        },
        includeExchanges: {
          type: "boolean",
          description: "발언 스레드 포함 여부 (기본 true)",
        },
        includeAiPolicy: {
          type: "boolean",
          description: "AI/데이터 정책 발언 포함 여부 (기본 true)",
        },
      },
      required: ["meetingId"],
      additionalProperties: false,
    },
  },
  {
    name: "search_by_speaker",
    description:
      "국무위원·발언자별 발언 이력을 검색합니다. 이름·직함·부처명으로 화자를 찾고, 선택적으로 키워드로 좁힙니다.",
    inputSchema: {
      type: "object",
      properties: {
        speaker: {
          type: "string",
          description: "발언자 이름·직함·부처 (예: 이재명, 과기정통부 장관, 한성숙)",
        },
        query: {
          type: "string",
          description: "발언 내용 추가 키워드",
        },
        since: { type: "string", description: "시작일 YYYY-MM-DD" },
        until: { type: "string", description: "종료일 YYYY-MM-DD" },
        limit: { type: "number", description: "반환 개수 (기본 20, 최대 50)" },
      },
      required: ["speaker"],
      additionalProperties: false,
    },
  },
];

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

export function listTools() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
}

export function callTool(
  name: string,
  args: Record<string, unknown> | undefined
): { ok: true; data: unknown } | { ok: false; error: string } {
  const a = args ?? {};
  switch (name) {
    case "list_meetings": {
      const { total, items } = filterMeetings({
        type: asString(a.type),
        since: asString(a.since),
        until: asString(a.until),
        limit: asNumber(a.limit),
        offset: asNumber(a.offset),
      });
      return {
        ok: true,
        data: {
          corpusGeneratedAt: getCorpus().generatedAt,
          total,
          count: items.length,
          meetings: items.map(meetingListItem),
        },
      };
    }
    case "search_meetings": {
      const query = asString(a.query);
      if (!query) return { ok: false, error: "query is required" };
      const result = searchMeetingThreads({
        query,
        ministry: asString(a.ministry),
        agenda: asString(a.agenda),
        type: asString(a.type),
        since: asString(a.since),
        until: asString(a.until),
        limit: asNumber(a.limit),
      });
      return { ok: true, data: result };
    }
    case "search_directives": {
      const result = searchDirectives({
        query: asString(a.query),
        ministry: asString(a.ministry),
        status: asString(a.status),
        tag: asString(a.tag),
        since: asString(a.since),
        until: asString(a.until),
        limit: asNumber(a.limit),
      });
      return { ok: true, data: result };
    }
    case "get_meeting_detail": {
      const meetingId = asString(a.meetingId);
      if (!meetingId) return { ok: false, error: "meetingId is required" };
      const detail = getMeetingDetail(meetingId, {
        includeExchanges: asBoolean(a.includeExchanges),
        includeAiPolicy: asBoolean(a.includeAiPolicy),
      });
      if (!detail) return { ok: false, error: `meeting not found: ${meetingId}` };
      return { ok: true, data: detail };
    }
    case "search_by_speaker": {
      const speaker = asString(a.speaker);
      if (!speaker) return { ok: false, error: "speaker is required" };
      const result = searchBySpeaker({
        speaker,
        query: asString(a.query),
        since: asString(a.since),
        until: asString(a.until),
        limit: asNumber(a.limit),
      });
      return { ok: true, data: result };
    }
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
