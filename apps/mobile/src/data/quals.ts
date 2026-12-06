import type { QualificationRequirement } from '@shavzak/scheduler';

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "חובש:1, קשר:1 22:00-06:00" → requirements; the hours are optional (shifts starting inside them). */
export function parseQuals(s: string): QualificationRequirement[] | null {
  const out: QualificationRequirement[] = [];
  for (const part of s.split(/[,،]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.+?)(?:\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2}))?$/.exec(part);
    if (!m) return null;
    const [tag, c] = m[1].split(':').map((x) => x.trim());
    const count = c === undefined ? 1 : Number(c);
    if (!tag || !Number.isInteger(count) || count < 1) return null;
    const pad = (t: string) => t.padStart(5, '0');
    if (m[2]) {
      const [from, to] = [pad(m[2]), pad(m[3])];
      if (!CLOCK.test(from) || !CLOCK.test(to)) return null;
      out.push({ tag, count, window: { from, to } });
    } else out.push({ tag, count });
  }
  return out;
}

export function formatQuals(qs: QualificationRequirement[] | undefined): string {
  return (qs ?? []).map((q) => `${q.tag}:${q.count}${q.window ? ` ${q.window.from}-${q.window.to}` : ''}`).join(', ');
}
