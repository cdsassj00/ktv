import type { Corpus, Meeting, Speaker, SpeakerMap } from "./types";
import corpusJson from "../generated/corpus.json";

const corpus = corpusJson as Corpus;

export function getCorpus(): Corpus {
  return corpus;
}

export function getMeetings(): Meeting[] {
  return corpus.meetings;
}

export function getMeeting(id: string): Meeting | undefined {
  return corpus.meetings.find((m) => m.id === id);
}

export function getSpeakers(): SpeakerMap {
  return corpus.speakers;
}

export function getSpeaker(id: string): Speaker | undefined {
  return corpus.speakers[id];
}

export function speakerName(id: string): string {
  return corpus.speakers[id]?.name ?? id;
}

export function speakerLabel(id: string): string {
  const s = corpus.speakers[id];
  if (!s) return id;
  const org = s.org ? ` · ${s.org}` : "";
  return `${s.name} (${s.role}${org})`;
}
