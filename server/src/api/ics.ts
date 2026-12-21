// Calendar file (iCalendar, RFC 5545) with the members' dates: objection deadlines of open cases, professional review
// dates and task due dates. All-day events. A deadline that is not verified says so in its title.

export interface CalendarItem { uid: string; date: string; title: string; description: string; url?: string | null }

const escText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (m) => `\\${m}`);
const ymd = (iso: string) => iso.slice(0, 10).replace(/-/g, '');
const nextDay = (iso: string) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

/** Fold lines longer than 75 octets (RFC 5545 §3.1), counting UTF-8 bytes so Hebrew is not cut mid-character. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function buildIcs(items: CalendarItem[], stamp = new Date()): string {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PlanGuard AI//he', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:PlanGuard מועדים', 'X-WR-TIMEZONE:Asia/Jerusalem'];
  for (const it of items) {
    lines.push('BEGIN:VEVENT', `UID:${it.uid}@planguard`, `DTSTAMP:${dtstamp}`, `DTSTART;VALUE=DATE:${ymd(it.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(it.date))}`,
      `SUMMARY:${escText(it.title)}`, `DESCRIPTION:${escText(it.description)}`, ...(it.url && /^https:\/\//.test(it.url) ? [`URL:${it.url}`] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escText(it.title)}`, 'TRIGGER:-P3D', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
