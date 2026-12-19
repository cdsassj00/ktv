/**
 * data/meetings/*.json + data/speakers.json → mcp/generated/corpus.json
 * Worker 번들에 넣을 검색용 코퍼스를 생성한다.
 */
import fs from "fs";
import path from "path";

type MeetingType = "cabinet" | "briefing" | "other";

interface CorpusMeeting {
  id: string;
  type: MeetingType;
  title: string;
  date: string;
  videoId: string;
  videoUrl: string;
  duration: number;
  thumbnail: string;
  tags: string[];
  summary: {
    oneLine: string;
    overview: string;
    agenda: { title: string; summary: string; timestamp: number }[];
    remarks: { speakerId: string; quote: string; context?: string; timestamp: number }[];
  };
  exchanges: {
    id: string;
    topic: string;
    turns: {
      speakerId: string;
      kind: string;
      summary: string;
      quote?: string;
      timestamp: number;
      inReplyTo: number | null;
    }[];
  }[];
  directives: {
    id: string;
    from: string;
    to: string[];
    content: string;
    timestamp: number;
    tags: string[];
    status: string;
    followUps: {
      meetingId: string;
      exchangeId?: string;
      summary: string;
      inferred?: boolean;
    }[];
  }[];
  aiDataPolicy: {
    topic: string;
    speakerId: string;
    summary: string;
    quote?: string;
    timestamp: number;
    tags: string[];
  }[];
}

interface CorpusSpeaker {
  name: string;
  role: string;
  org: string;
}

const ROOT = path.join(__dirname, "..");
const MEETINGS_DIR = path.join(ROOT, "data", "meetings");
const SPEAKERS_FILE = path.join(ROOT, "data", "speakers.json");
const OUT_DIR = path.join(ROOT, "mcp", "generated");
const OUT_FILE = path.join(OUT_DIR, "corpus.json");

function normalizeMeeting(raw: Record<string, unknown>): CorpusMeeting {
  const summary = (raw.summary as Record<string, unknown> | undefined) ?? {};
  return {
    id: String(raw.id ?? ""),
    type: (raw.type as MeetingType) ?? "other",
    title: String(raw.title ?? ""),
    date: String(raw.date ?? ""),
    videoId: String(raw.videoId ?? ""),
    videoUrl: String(raw.videoUrl ?? ""),
    duration: Number(raw.duration ?? 0),
    thumbnail: String(raw.thumbnail ?? ""),
    tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
    summary: {
      oneLine: String(summary.oneLine ?? ""),
      overview: String(summary.overview ?? ""),
      agenda: Array.isArray(summary.agenda)
        ? (summary.agenda as CorpusMeeting["summary"]["agenda"])
        : [],
      remarks: Array.isArray(summary.remarks)
        ? (summary.remarks as CorpusMeeting["summary"]["remarks"])
        : [],
    },
    exchanges: (Array.isArray(raw.exchanges) ? raw.exchanges : []).map((ex) => {
      const e = ex as Record<string, unknown>;
      return {
        id: String(e.id ?? ""),
        topic: String(e.topic ?? ""),
        turns: (Array.isArray(e.turns) ? e.turns : []).map((t) => {
          const turn = t as Record<string, unknown>;
          return {
            speakerId: String(turn.speakerId ?? ""),
            kind: String(turn.kind ?? "발언"),
            summary: String(turn.summary ?? ""),
            quote: turn.quote ? String(turn.quote) : undefined,
            timestamp: Number(turn.timestamp ?? 0),
            inReplyTo:
              turn.inReplyTo === null || turn.inReplyTo === undefined
                ? null
                : Number(turn.inReplyTo),
          };
        }),
      };
    }),
    directives: (Array.isArray(raw.directives) ? raw.directives : []).map((d) => {
      const dir = d as Record<string, unknown>;
      return {
        id: String(dir.id ?? ""),
        from: String(dir.from ?? ""),
        to: Array.isArray(dir.to) ? (dir.to as string[]) : [],
        content: String(dir.content ?? ""),
        timestamp: Number(dir.timestamp ?? 0),
        tags: Array.isArray(dir.tags) ? (dir.tags as string[]) : [],
        status: String(dir.status ?? "issued"),
        followUps: Array.isArray(dir.followUps)
          ? (dir.followUps as CorpusMeeting["directives"][number]["followUps"])
          : [],
      };
    }),
    aiDataPolicy: (Array.isArray(raw.aiDataPolicy) ? raw.aiDataPolicy : []).map((a) => {
      const item = a as Record<string, unknown>;
      return {
        topic: String(item.topic ?? ""),
        speakerId: String(item.speakerId ?? ""),
        summary: String(item.summary ?? ""),
        quote: item.quote ? String(item.quote) : undefined,
        timestamp: Number(item.timestamp ?? 0),
        tags: Array.isArray(item.tags) ? (item.tags as string[]) : [],
      };
    }),
  };
}

function main() {
  if (!fs.existsSync(MEETINGS_DIR)) {
    throw new Error(`meetings directory not found: ${MEETINGS_DIR}`);
  }

  const files = fs.readdirSync(MEETINGS_DIR).filter((f) => f.endsWith(".json"));
  const meetings = files
    .map((f) => {
      const raw = JSON.parse(fs.readFileSync(path.join(MEETINGS_DIR, f), "utf-8")) as Record<
        string,
        unknown
      >;
      return normalizeMeeting(raw);
    })
    .filter((m) => m.id)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const speakersRaw = fs.existsSync(SPEAKERS_FILE)
    ? (JSON.parse(fs.readFileSync(SPEAKERS_FILE, "utf-8")) as Record<string, CorpusSpeaker>)
    : {};
  const speakers: Record<string, CorpusSpeaker> = {};
  for (const [id, s] of Object.entries(speakersRaw)) {
    speakers[id] = {
      name: s.name ?? id,
      role: s.role ?? "",
      org: s.org ?? "",
    };
  }

  const corpus = {
    generatedAt: new Date().toISOString(),
    meetingCount: meetings.length,
    meetings,
    speakers,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(corpus), "utf-8");

  const sizeKb = Math.round(fs.statSync(OUT_FILE).size / 1024);
  console.log(
    `MCP corpus written: ${OUT_FILE} (${meetings.length} meetings, ${Object.keys(speakers).length} speakers, ${sizeKb} KB)`
  );
}

main();
