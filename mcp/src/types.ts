export type MeetingType = "cabinet" | "briefing" | "other";

export interface AgendaItem {
  title: string;
  summary: string;
  timestamp: number;
}

export interface Remark {
  speakerId: string;
  quote: string;
  context?: string;
  timestamp: number;
}

export interface ExchangeTurn {
  speakerId: string;
  kind: string;
  summary: string;
  quote?: string;
  timestamp: number;
  inReplyTo: number | null;
}

export interface Exchange {
  id: string;
  topic: string;
  turns: ExchangeTurn[];
}

export interface DirectiveFollowUp {
  meetingId: string;
  exchangeId?: string;
  summary: string;
  inferred?: boolean;
}

export interface Directive {
  id: string;
  from: string;
  to: string[];
  content: string;
  timestamp: number;
  tags: string[];
  status: string;
  followUps: DirectiveFollowUp[];
}

export interface AiDataPolicyItem {
  topic: string;
  speakerId: string;
  summary: string;
  quote?: string;
  timestamp: number;
  tags: string[];
}

export interface Meeting {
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
    agenda: AgendaItem[];
    remarks: Remark[];
  };
  exchanges: Exchange[];
  directives: Directive[];
  aiDataPolicy: AiDataPolicyItem[];
}

export interface Speaker {
  name: string;
  role: string;
  org: string;
}

export type SpeakerMap = Record<string, Speaker>;

export interface Corpus {
  generatedAt: string;
  meetingCount: number;
  meetings: Meeting[];
  speakers: SpeakerMap;
}

export const TYPE_LABELS: Record<MeetingType, string> = {
  cabinet: "국무회의",
  briefing: "국민업무보고",
  other: "기타",
};
