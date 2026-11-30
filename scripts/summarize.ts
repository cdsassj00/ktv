/**
 * 자막을 LLM map-reduce로 요약해 data/meetings/*.json 을 생성한다.
 *
 * 1) map    — 15분 단위 청크별로 발언 단위 분리 + 화자 추론 (light 모델, speakers.json 명부 주입)
 * 2) reduce — 청크 결과를 통합해 구조화 요약(안건/발언 스레드/지시/AI·데이터 정책) 생성 (main 모델)
 * 3) link   — 기존 회의의 미결 지시와 새 회의 내용을 대조해 후속 보고를 "추정 연결" (light 모델)
 *
 * LLM 공급자·모델 선택은 scripts/llm.ts 참고 (Claude / OpenAI GPT / OpenRouter).
 * 선택 환경변수: MAX_MEETINGS(1회 실행당 처리 수, 기본 3)
 */
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { ask, assertLlmEnv, describeLlm } from "./llm";
import {
  DATA_DIR,
  extractJson,
  log,
  MEETINGS_DIR,
  QUEUE_FILE,
  QueueItem,
  readJson,
  TRANSCRIPTS_DIR,
  TranscriptSegment,
  writeJson,
} from "./lib";

const CHUNK_SECONDS = 900; // 15분

interface MappedSegment {
  speakerId: string | null;
  kind: "지시" | "보고" | "답변" | "질문" | "추가질문" | "발언";
  summary: string;
  quote?: string;
  timestamp: number;
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function chunkTranscript(segments: TranscriptSegment[]): { start: number; text: string }[] {
  const chunks: { start: number; text: string }[] = [];
  let cur: string[] = [];
  let curStart = 0;
  for (const seg of segments) {
    if (cur.length === 0) curStart = seg.start;
    cur.push(`[${fmtTime(seg.start)}] ${seg.text}`);
    if (seg.start - curStart >= CHUNK_SECONDS) {
      chunks.push({ start: curStart, text: cur.join("\n") });
      cur = [];
    }
  }
  if (cur.length > 0) chunks.push({ start: curStart, text: cur.join("\n") });
  return chunks;
}

type RosterEntry = { name: string; role: string; org: string; term?: { from: string; to?: string } };

/**
 * 회의 날짜 기준 명부. 그 날짜에 재직하지 않은 사람은 아예 빼고, 남은 사람의
 * 재임 기간을 함께 적는다. 이러면 LLM이 "총리"를 전임자 이름으로 채우는 사고를
 * 막을 수 있다(2026-09-08 제39회 요약이 전임 총리 실명을 넣은 사례).
 * term이 없는 사람은 기간 정보가 없다는 뜻이므로 그대로 둔다.
 */
function speakerRoster(meetingDate: string): string {
  const speakers = readJson<Record<string, RosterEntry>>(path.join(DATA_DIR, "speakers.json"), {});
  return Object.entries(speakers)
    .filter(([, s]) => {
      if (!s.term) return true;
      if (s.term.from && meetingDate < s.term.from) return false;
      if (s.term.to && meetingDate > s.term.to) return false;
      return true;
    })
    .map(([id, s]) => {
      const term = s.term ? ` · 재임 ${s.term.from}~${s.term.to ?? "현재"}` : "";
      return `- ${id}: ${s.name} (${s.role}, ${s.org}${term})`;
    })
    .join("\n");
}

async function mapChunk(item: QueueItem, chunk: { start: number; text: string }, roster: string) {
  const prompt = `당신은 한국 정부 회의 영상의 자동자막을 분석하는 전문가입니다.
아래는 "${item.title}" 영상의 자막 일부입니다. 자동자막이라 오탈자·인명 오인식이 있을 수 있으니 문맥으로 보정하세요.

## 국무위원 명부 (화자 추론에 사용, speakerId는 반드시 이 목록의 키만 사용)
${roster}

## 자막 ([분:초] 표시 포함)
${chunk.text}

## 지시
자막을 의미 있는 발언 단위로 분리하고 각 발언에 대해 다음을 판단하세요:
- speakerId: 명부에서 추론. 문맥상 확신할 수 없으면 null (추측 금지)
- summary·quote에 사람 이름을 쓰지 말 것. 자막에 이름이 실제로 나오지 않으면
  "총리", "행정안전부 장관"처럼 직책으로만 지칭한다 (전임자 이름이 끼어드는 사고 방지)
- kind: "지시" | "보고" | "답변" | "질문" | "추가질문" | "발언"
- summary: 발언 요지 1~2문장
- quote: 핵심 직접 인용 (자막 오탈자를 보정한 문장, 중요 발언에만)
- timestamp: 발언 시작 시점(초 단위 정수)

또한 AI·데이터 정책(AI 기본법, 인공지능 산업, 데이터 개방·거버넌스, 디지털 정책 등)과 관련된 발언이 있으면 표시하세요.

JSON만 출력:
{"segments":[{"speakerId":"...","kind":"...","summary":"...","quote":"...","timestamp":0}],"aiDataRelated":[0,2]}
(aiDataRelated는 AI·데이터 정책 관련 segments의 인덱스 배열)`;
  // 잘린 응답이 복구돼 aiDataRelated가 없을 수 있으므로 기본값으로 정규화
  const parse = (t: string) => {
    const r = extractJson<{ segments?: MappedSegment[]; aiDataRelated?: number[] }>(t);
    return { segments: r.segments ?? [], aiDataRelated: r.aiDataRelated ?? [] };
  };
  const text = await ask(prompt, 12000, "light");
  try {
    return parse(text);
  } catch {
    // LLM이 이따금 깨진 JSON을 반환한다 — 더 엄격히, 더 넉넉한 한도로 재요청
    const retry = await ask(
      prompt + "\n\n주의: 반드시 유효한 JSON만 출력하라. 문자열 값 안의 큰따옴표는 \\\" 로 escape하고, 코드펜스(```)는 쓰지 마라.",
      12000,
      "light"
    );
    return parse(retry);
  }
}

/**
 * LLM이 스키마를 살짝 비껴 쓴 경우를 제자리로 돌린다.
 *
 * agenda·remarks는 summary 안에 있어야 하는데(MeetingSummary), 모델이 최상위에
 * 평평하게 내놓는 일이 있다. 그러면 데이터는 멀쩡한데 화면만 "안건 0개"가 된다
 * — 파이프라인도 점검도 통과하므로 아무도 모른다(제50회 사례). 저장 직전에 옮긴다.
 */
function normalizeMeeting(meeting: Record<string, unknown>): Record<string, unknown> {
  const summary = meeting.summary;
  if (!summary || typeof summary !== "object") return meeting;
  const s = summary as Record<string, unknown>;
  const out = { ...meeting };
  for (const key of ["agenda", "remarks"] as const) {
    const inSummary = s[key];
    const atTop = out[key];
    const summaryEmpty = !Array.isArray(inSummary) || inSummary.length === 0;
    if (summaryEmpty && Array.isArray(atTop) && atTop.length > 0) {
      s[key] = atTop;
      log(`  스키마 교정: 최상위 ${key} ${atTop.length}건을 summary.${key}로 이동`);
    }
    delete out[key];
    if (!Array.isArray(s[key])) s[key] = [];
  }
  return { ...out, summary: s };
}

async function reduceMeeting(
  item: QueueItem,
  mapped: { segments: MappedSegment[]; aiDataRelated: number[] }[],
  roster: string
) {
  const allSegments = mapped.flatMap((m) => m.segments);
  const aiFlagged = mapped.flatMap((m) => m.aiDataRelated.map((i) => m.segments[i]).filter(Boolean));
  const date = item.publishedAt.slice(0, 10);
  const id = `${date}-${item.type}-${item.videoId.slice(0, 6)}`;

  const prompt = `당신은 한국 정부 회의 요약 전문가입니다. "${item.title}" (${date}) 회의의 발언 분석 결과를 통합해 최종 구조화 요약을 만드세요.

## 국무위원 명부
${roster}

## 발언 분석 결과 (시간순)
${JSON.stringify(allSegments, null, 1)}

## AI·데이터 정책 관련으로 표시된 발언
${JSON.stringify(aiFlagged, null, 1)}

## 출력 규칙
- 모든 항목에 timestamp(초, 위 분석 결과의 값 사용) 필수 — 임의로 지어내지 말 것
- exchanges: 발언들을 "지시→답변→추가질문"처럼 실제로 주고받은 대화 단위로 묶기. 연결이 불확실하면 묶지 말 것. turns[].inReplyTo 는 같은 exchange 안에서 응답 대상 turn의 인덱스(시작 발언은 null)
- directives: 대통령·총리의 명시적 지시만 추출. from/to는 명부의 speakerId
- aiDataPolicy: AI·데이터 정책 발언 정리. tags는 다음 중에서 선택하되 필요시 추가: AI기본법, 규제, 데이터거버넌스, 공공데이터, AI예산, 인재양성, AI인프라, 데이터산업
- speakerId를 확신할 수 없는 발언은 "unknown" 사용
- 요약은 중립적·사실적으로. 자막에 없는 내용을 지어내지 말 것
- 부처명은 회의 날짜와 자막 문맥에 맞게 쓴다. 2026-01-02 이후에는 경제정책의 재정경제부와 예산의 기획예산처를 구분하고, 옛 부처명으로 합쳐 쓰지 말 것
- 인명은 자막에 그 이름이 실제로 등장할 때만 쓴다. 등장하지 않으면 "총리",
  "해당 부처 장관"처럼 직책으로 서술할 것 — 명부나 사전지식으로 이름을 채우면
  전임자 실명이 현직처럼 실리는 오보가 된다(제39회 국무회의 사례)
- 위 명부는 이 회의 날짜(${date}) 기준 재직자만 담고 있다. 목록에 없는 사람의
  이름·직책을 끌어오지 말 것

JSON만 출력 (스키마):
{
  "id": "${id}",
  "type": "${item.type}",
  "title": "회의 공식 명칭 (제목에서 추출, 예: 제56회 국무회의)",
  "date": "${date}",
  "summary": {
    "oneLine": "한 줄 요약",
    "overview": "3~5문단 전체 요약 (문단은 \\n\\n 구분)",
    "agenda": [{"title":"안건명","summary":"...","timestamp":0}],
    "remarks": [{"speakerId":"...","quote":"...","context":"...","timestamp":0}]
  },
  "exchanges": [{"id":"ex-01","topic":"...","turns":[{"speakerId":"...","kind":"지시","summary":"...","quote":"...","timestamp":0,"inReplyTo":null}]}],
  "directives": [{"id":"dir-${date}-01","from":"...","to":["..."],"content":"...","timestamp":0,"tags":["..."],"status":"issued","followUps":[]}],
  "aiDataPolicy": [{"topic":"...","speakerId":"...","summary":"...","quote":"...","timestamp":0,"tags":["..."]}],
  "tags": ["..."]
}`;
  // 3시간짜리 업무보고는 통합 요약 출력이 커서 잘리기 쉽다 → 넉넉히.
  const reduceMaxTokens = Number(process.env.REDUCE_MAX_TOKENS) || 32000;
  const text = await ask(prompt, reduceMaxTokens, "main");
  const meeting = normalizeMeeting(extractJson<Record<string, unknown>>(text));
  return {
    ...meeting,
    id,
    type: item.type,
    date,
    videoId: item.videoId,
    videoUrl: `https://youtu.be/${item.videoId}`,
    duration: item.duration,
    thumbnail: item.thumbnail,
    // 같은 회의의 다른 공식 채널 영상(참고 링크) — 요약엔 안 쓰고 출처로만 남긴다
    sources: item.sources ?? [],
  };
}

/** 기존 회의의 미결 지시 ↔ 새 회의의 후속 보고 자동 연결 */
async function linkFollowUps(newMeeting: Record<string, unknown>) {
  if (!fs.existsSync(MEETINGS_DIR)) return;
  type MeetingFile = {
    file: string;
    data: {
      id: string;
      date: string;
      directives?: {
        id: string;
        to: string[];
        content: string;
        status: string;
        followUps: unknown[];
      }[];
    };
  };
  const open: { meeting: MeetingFile; dirIndex: number }[] = [];
  const files: MeetingFile[] = fs
    .readdirSync(MEETINGS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({
      file: path.join(MEETINGS_DIR, f),
      data: readJson<MeetingFile["data"]>(path.join(MEETINGS_DIR, f), { id: "", date: "" }),
    }));
  for (const mf of files) {
    if (mf.data.id === newMeeting.id || (mf.data.date as string) >= (newMeeting.date as string)) continue;
    (mf.data.directives ?? []).forEach((d, i) => {
      if (d.status !== "reported") open.push({ meeting: mf, dirIndex: i });
    });
  }
  if (open.length === 0) return;

  const prompt = `이전 회의들의 미결 지시 목록과 새 회의의 내용입니다. 새 회의에서 각 지시에 대한 후속 보고가 있었는지 판단하세요. 확신이 없으면 매칭하지 마세요.

## 미결 지시
${JSON.stringify(open.map((o, i) => ({ index: i, content: o.meeting.data.directives![o.dirIndex].content, to: o.meeting.data.directives![o.dirIndex].to })), null, 1)}

## 새 회의 (${newMeeting.date})
${JSON.stringify({ exchanges: newMeeting.exchanges, summary: newMeeting.summary }, null, 1)}

JSON만 출력: {"matches":[{"index":0,"exchangeId":"ex-01","summary":"후속 보고 내용 한 줄"}]}
(매칭 없으면 {"matches":[]})`;
  const text = await ask(prompt, 2000, "light");
  const { matches } = extractJson<{ matches: { index: number; exchangeId?: string; summary: string }[] }>(text);

  const touched = new Set<string>();
  for (const m of matches) {
    const target = open[m.index];
    if (!target) continue;
    const d = target.meeting.data.directives![target.dirIndex];
    d.status = "reported";
    d.followUps.push({
      meetingId: newMeeting.id,
      exchangeId: m.exchangeId,
      summary: m.summary,
      inferred: true,
    });
    touched.add(target.meeting.file);
    log(`지시-후속보고 연결(추정): "${d.content.slice(0, 40)}…" → ${newMeeting.id}`);
  }
  for (const mf of files) {
    if (touched.has(mf.file)) writeJson(mf.file, mf.data);
  }
}

export async function summarize(): Promise<number> {
  assertLlmEnv();
  log(`LLM: ${describeLlm()}`);
  const queue = readJson<QueueItem[]>(QUEUE_FILE, []);
  const n = Number(process.env.MAX_MEETINGS);
  const maxMeetings = Number.isFinite(n) && n > 0 ? n : 3;
  let processed = 0;
  const remaining: QueueItem[] = [];

  // 회당 처리 한도(MAX_MEETINGS)가 있으므로, 사용자가 실제로 찾는 국무회의를
  // 홍보 클립·업무보고보다 먼저 요약·공개하도록 우선순위로 정렬한다.
  // (같은 종류 안에서는 최신 회의 우선)
  const priority = (t: string) => (t === "cabinet" ? 0 : t === "briefing" ? 1 : 2);
  const ordered = [...queue].sort(
    (a, b) => priority(a.type) - priority(b.type) || (a.publishedAt < b.publishedAt ? 1 : -1)
  );

  for (const item of ordered) {
    const transcriptFile = path.join(TRANSCRIPTS_DIR, `${item.videoId}.json`);
    if (!fs.existsSync(transcriptFile) || processed >= maxMeetings) {
      remaining.push(item);
      continue;
    }
    const segments = readJson<TranscriptSegment[]>(transcriptFile, []);
    if (segments.length === 0) {
      remaining.push(item);
      continue;
    }

    // 한 회의의 요약 실패(예: LLM이 깨진 JSON 반환)가 파이프라인 전체를
    // 중단시키지 않도록 회의 단위로 격리한다. 실패분은 큐에 남겨 재시도한다.
    try {
      log(`요약 시작: ${item.title}`);
      // 명부는 회의 날짜 기준으로 만든다 — 회의 시점에 재직하지 않은 사람은 제외된다
      const roster = speakerRoster(item.publishedAt.slice(0, 10));
      const chunks = chunkTranscript(segments);
      log(`  청크 ${chunks.length}개 (15분 단위)`);
      const mapped = [];
      for (const [i, chunk] of chunks.entries()) {
        log(`  map ${i + 1}/${chunks.length}…`);
        mapped.push(await mapChunk(item, chunk, roster));
      }
      log("  reduce…");
      const meeting = await reduceMeeting(item, mapped, roster);
      const date = item.publishedAt.slice(0, 10);
      const outFile = path.join(MEETINGS_DIR, `${date}_${item.type}-${item.videoId.slice(0, 6)}.json`);
      writeJson(outFile, meeting);
      log(`  저장: ${outFile}`);

      log("  지시-후속보고 연결 검사…");
      await linkFollowUps(meeting as Record<string, unknown>);
      processed += 1;
    } catch (e) {
      log(`요약 실패(다음 실행에서 재시도): ${item.title} — ${(e as Error).message}`);
      remaining.push(item);
    }
  }

  writeJson(QUEUE_FILE, remaining);
  log(`완료: ${processed}건 요약, ${remaining.length}건 큐에 남음`);
  return processed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  summarize().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
