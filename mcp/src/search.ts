import { getMeetings, getSpeakers, speakerLabel, speakerName } from "./corpus";
import type { Meeting, MeetingType, SpeakerMap } from "./types";
import { TYPE_LABELS } from "./types";

export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

/** 공백 분리 토큰이 모두 haystack에 포함되면 true (한글 부분일치) */
export function matchesText(haystack: string, query: string): boolean {
  const q = normalizeQuery(query);
  if (!q) return true;
  const hay = haystack.toLowerCase();
  return q.split(" ").every((token) => token.length === 0 || hay.includes(token));
}

export function resolveTypeFilter(type?: string): MeetingType | undefined {
  if (!type) return undefined;
  const t = type.trim().toLowerCase();
  if (t === "cabinet" || t === "국무회의") return "cabinet";
  if (t === "briefing" || t === "국민업무보고" || t === "업무보고") return "briefing";
  if (t === "other" || t === "기타") return "other";
  return undefined;
}

export function filterMeetings(opts: {
  type?: string;
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}): { total: number; items: Meeting[] } {
  const type = resolveTypeFilter(opts.type);
  let list = getMeetings();
  if (type) list = list.filter((m) => m.type === type);
  if (opts.since) list = list.filter((m) => m.date >= opts.since!);
  if (opts.until) list = list.filter((m) => m.date <= opts.until!);
  const total = list.length;
  const offset = Math.max(0, opts.offset ?? 0);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
  return { total, items: list.slice(offset, offset + limit) };
}

export function meetingListItem(m: Meeting) {
  return {
    id: m.id,
    type: m.type,
    typeLabel: TYPE_LABELS[m.type],
    title: m.title,
    date: m.date,
    oneLine: m.summary.oneLine,
    tags: m.tags,
    videoUrl: m.videoUrl,
    videoId: m.videoId,
    durationSec: m.duration,
    directiveCount: m.directives.length,
    exchangeCount: m.exchanges.length,
    aiPolicyCount: m.aiDataPolicy.length,
  };
}

/** 흔한 부처 약칭 → 확장 검색어 */
const ORG_ALIASES: Record<string, string[]> = {
  과기정통부: ["과학기술정보통신부", "msit"],
  과기부: ["과학기술정보통신부", "msit"],
  기재부: ["재정경제부", "기획재정부", "moef"],
  재경부: ["재정경제부", "moef"],
  행안부: ["행정안전부", "mois"],
  문체부: ["문화체육관광부", "mcst"],
  농식품부: ["농림축산식품부", "mafra"],
  국토부: ["국토교통부", "molit"],
  산업부: ["산업통상자원부", "motie"],
  복지부: ["보건복지부", "mohw"],
  환경부: ["기후에너지환경부", "환경부"],
  외교부: ["외교부", "mofa"],
  법무부: ["법무부", "moj"],
  국방부: ["국방부", "mnd"],
  통일부: ["통일부", "unikorea"],
  해수부: ["해양수산부", "mof"],
  중기부: ["중소벤처기업부", "mss"],
  여가부: ["여성가족부"],
  대통령: ["대통령", "president"],
  총리: ["국무총리", "pm"],
};

function expandOrgQuery(query: string): string[] {
  const q = normalizeQuery(query);
  const extras = ORG_ALIASES[q] ?? [];
  return [q, ...extras.map(normalizeQuery)];
}

/** 부처/조직명으로 speakerId 후보 찾기 */
export function findSpeakerIdsByOrgOrName(query: string, speakers: SpeakerMap): string[] {
  const needles = expandOrgQuery(query).filter(Boolean);
  if (needles.length === 0) return [];
  const ids: string[] = [];
  for (const [id, s] of Object.entries(speakers)) {
    const blob = `${id} ${s.name} ${s.role} ${s.org}`.toLowerCase();
    if (needles.some((n) => matchesText(blob, n) || blob.includes(n))) ids.push(id);
  }
  return ids;
}

export interface SearchHit {
  meetingId: string;
  meetingTitle: string;
  date: string;
  videoId: string;
  videoUrl: string;
  kind: string;
  topic?: string;
  speakerId?: string;
  speakerName?: string;
  timestamp: number;
  text: string;
  quote?: string;
  exchangeId?: string;
  tags?: string[];
  score: number;
}

function scoreMatch(text: string, query: string): number {
  const q = normalizeQuery(query);
  if (!q) return 0;
  const hay = text.toLowerCase();
  let score = 0;
  for (const token of q.split(" ")) {
    if (!token) continue;
    if (hay.includes(token)) score += 2;
    if (hay.startsWith(token)) score += 1;
  }
  return score;
}

export function searchMeetingThreads(opts: {
  query: string;
  ministry?: string;
  agenda?: string;
  type?: string;
  since?: string;
  until?: string;
  limit?: number;
}): { total: number; hits: SearchHit[] } {
  const speakers = getSpeakers();
  const type = resolveTypeFilter(opts.type);
  const ministryIds = opts.ministry
    ? findSpeakerIdsByOrgOrName(opts.ministry, speakers)
    : [];
  if (opts.ministry && ministryIds.length === 0) {
    return { total: 0, hits: [] };
  }
  const limit = Math.min(50, Math.max(1, opts.limit ?? 15));
  const hits: SearchHit[] = [];

  for (const m of getMeetings()) {
    if (type && m.type !== type) continue;
    if (opts.since && m.date < opts.since) continue;
    if (opts.until && m.date > opts.until) continue;

    const agendaNeedle = opts.agenda ? normalizeQuery(opts.agenda) : "";
    if (agendaNeedle) {
      const agendaBlob = m.summary.agenda
        .map((a) => `${a.title} ${a.summary}`)
        .join(" ")
        .toLowerCase();
      const tagBlob = m.tags.join(" ").toLowerCase();
      if (!agendaBlob.includes(agendaNeedle) && !tagBlob.includes(agendaNeedle)) {
        // 안건 필터가 있어도 발언 스레드 topic에서 매칭되면 통과
        const topicHit = m.exchanges.some((ex) =>
          matchesText(ex.topic, opts.agenda!)
        );
        if (!topicHit) continue;
      }
    }

    for (const a of m.summary.agenda) {
      const text = `${a.title} — ${a.summary}`;
      if (opts.query && !matchesText(text, opts.query)) continue;
      const score = opts.query ? scoreMatch(text, opts.query) : 1;
      hits.push({
        meetingId: m.id,
        meetingTitle: m.title,
        date: m.date,
        videoId: m.videoId,
        videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${a.timestamp}`,
        kind: "안건",
        timestamp: a.timestamp,
        text,
        score,
      });
    }

    for (const ex of m.exchanges) {
      for (const t of ex.turns) {
        if (ministryIds.length > 0 && !ministryIds.includes(t.speakerId)) continue;
        const text = `${ex.topic} ${t.summary} ${t.quote ?? ""}`;
        const score = opts.query ? scoreMatch(text, opts.query) : 1;
        if (opts.query && !matchesText(text, opts.query)) continue;
        hits.push({
          meetingId: m.id,
          meetingTitle: m.title,
          date: m.date,
          videoId: m.videoId,
          videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${t.timestamp}`,
          kind: t.kind,
          topic: ex.topic,
          speakerId: t.speakerId,
          speakerName: speakerName(t.speakerId),
          timestamp: t.timestamp,
          text: t.summary,
          quote: t.quote,
          exchangeId: ex.id,
          score,
        });
      }
    }

    for (const ai of m.aiDataPolicy) {
      if (ministryIds.length > 0 && !ministryIds.includes(ai.speakerId)) continue;
      const text = `${ai.topic} ${ai.summary} ${ai.quote ?? ""} ${ai.tags.join(" ")}`;
      if (opts.query && !matchesText(text, opts.query)) continue;
      hits.push({
        meetingId: m.id,
        meetingTitle: m.title,
        date: m.date,
        videoId: m.videoId,
        videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${ai.timestamp}`,
        kind: "AI·데이터",
        topic: ai.topic,
        speakerId: ai.speakerId,
        speakerName: speakerName(ai.speakerId),
        timestamp: ai.timestamp,
        text: ai.summary,
        quote: ai.quote,
        tags: ai.tags,
        score: opts.query ? scoreMatch(text, opts.query) : 1,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || (a.date < b.date ? 1 : -1));
  return { total: hits.length, hits: hits.slice(0, limit) };
}

export function searchDirectives(opts: {
  query?: string;
  ministry?: string;
  status?: string;
  tag?: string;
  since?: string;
  until?: string;
  limit?: number;
}) {
  const speakers = getSpeakers();
  const ministryIds = opts.ministry
    ? findSpeakerIdsByOrgOrName(opts.ministry, speakers)
    : [];
  if (opts.ministry && ministryIds.length === 0) {
    return { total: 0, items: [] };
  }
  const status = opts.status?.trim().toLowerCase();
  const tag = opts.tag ? normalizeQuery(opts.tag) : "";
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const results: {
    meetingId: string;
    meetingTitle: string;
    date: string;
    videoUrl: string;
    directive: {
      id: string;
      from: string;
      fromLabel: string;
      to: string[];
      toLabels: string[];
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
    };
  }[] = [];

  for (const m of getMeetings()) {
    if (opts.since && m.date < opts.since) continue;
    if (opts.until && m.date > opts.until) continue;
    for (const d of m.directives) {
      if (status && d.status.toLowerCase() !== status) continue;
      if (tag && !d.tags.some((t) => t.toLowerCase().includes(tag))) continue;
      if (ministryIds.length > 0) {
        const involved = [d.from, ...d.to];
        if (!involved.some((id) => ministryIds.includes(id))) continue;
      }
      if (opts.query) {
        const blob = `${d.content} ${d.tags.join(" ")} ${d.followUps.map((f) => f.summary).join(" ")}`;
        if (!matchesText(blob, opts.query)) continue;
      }
      results.push({
        meetingId: m.id,
        meetingTitle: m.title,
        date: m.date,
        videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${d.timestamp}`,
        directive: {
          id: d.id,
          from: d.from,
          fromLabel: speakerLabel(d.from),
          to: d.to,
          toLabels: d.to.map(speakerLabel),
          content: d.content,
          timestamp: d.timestamp,
          tags: d.tags,
          status: d.status,
          followUps: d.followUps,
        },
      });
    }
  }

  return { total: results.length, items: results.slice(0, limit) };
}

export function getMeetingDetail(
  meetingId: string,
  opts?: { includeExchanges?: boolean; includeAiPolicy?: boolean }
) {
  const m = getMeetings().find((x) => x.id === meetingId);
  if (!m) return null;
  const includeExchanges = opts?.includeExchanges !== false;
  const includeAiPolicy = opts?.includeAiPolicy !== false;

  return {
    id: m.id,
    type: m.type,
    typeLabel: TYPE_LABELS[m.type],
    title: m.title,
    date: m.date,
    videoId: m.videoId,
    videoUrl: m.videoUrl,
    durationSec: m.duration,
    thumbnail: m.thumbnail,
    tags: m.tags,
    summary: m.summary,
    directives: m.directives.map((d) => ({
      ...d,
      fromLabel: speakerLabel(d.from),
      toLabels: d.to.map(speakerLabel),
    })),
    exchanges: includeExchanges
      ? m.exchanges.map((ex) => ({
          ...ex,
          turns: ex.turns.map((t) => ({
            ...t,
            speakerLabel: speakerLabel(t.speakerId),
          })),
        }))
      : undefined,
    aiDataPolicy: includeAiPolicy
      ? m.aiDataPolicy.map((a) => ({
          ...a,
          speakerLabel: speakerLabel(a.speakerId),
        }))
      : undefined,
  };
}

export function searchBySpeaker(opts: {
  speaker?: string;
  query?: string;
  since?: string;
  until?: string;
  limit?: number;
}) {
  const speakers = getSpeakers();
  const speakerIds = opts.speaker
    ? findSpeakerIdsByOrgOrName(opts.speaker, speakers)
    : [];
  if (opts.speaker && speakerIds.length === 0) {
    return {
      matchedSpeakers: [],
      total: 0,
      items: [] as {
        meetingId: string;
        meetingTitle: string;
        date: string;
        kind: string;
        topic?: string;
        speakerId: string;
        speakerLabel: string;
        timestamp: number;
        text: string;
        quote?: string;
        videoUrl: string;
      }[],
    };
  }

  const idSet = new Set(speakerIds);
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const items: {
    meetingId: string;
    meetingTitle: string;
    date: string;
    kind: string;
    topic?: string;
    speakerId: string;
    speakerLabel: string;
    timestamp: number;
    text: string;
    quote?: string;
    videoUrl: string;
  }[] = [];

  for (const m of getMeetings()) {
    if (opts.since && m.date < opts.since) continue;
    if (opts.until && m.date > opts.until) continue;

    for (const ex of m.exchanges) {
      for (const t of ex.turns) {
        if (idSet.size > 0 && !idSet.has(t.speakerId)) continue;
        const text = `${t.summary} ${t.quote ?? ""}`;
        if (opts.query && !matchesText(`${ex.topic} ${text}`, opts.query)) continue;
        items.push({
          meetingId: m.id,
          meetingTitle: m.title,
          date: m.date,
          kind: t.kind,
          topic: ex.topic,
          speakerId: t.speakerId,
          speakerLabel: speakerLabel(t.speakerId),
          timestamp: t.timestamp,
          text: t.summary,
          quote: t.quote,
          videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${t.timestamp}`,
        });
      }
    }

    for (const r of m.summary.remarks) {
      if (idSet.size > 0 && !idSet.has(r.speakerId)) continue;
      if (opts.query && !matchesText(`${r.quote} ${r.context ?? ""}`, opts.query)) continue;
      items.push({
        meetingId: m.id,
        meetingTitle: m.title,
        date: m.date,
        kind: "핵심발언",
        speakerId: r.speakerId,
        speakerLabel: speakerLabel(r.speakerId),
        timestamp: r.timestamp,
        text: r.context ?? r.quote,
        quote: r.quote,
        videoUrl: `${m.videoUrl}${m.videoUrl.includes("?") ? "&" : "?"}t=${r.timestamp}`,
      });
    }
  }

  items.sort((a, b) => (a.date < b.date ? 1 : -1));
  return {
    matchedSpeakers: speakerIds.map((id) => ({
      id,
      ...speakers[id],
      label: speakerLabel(id),
    })),
    total: items.length,
    items: items.slice(0, limit),
  };
}
