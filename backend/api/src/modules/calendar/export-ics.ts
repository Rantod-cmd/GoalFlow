// Builds an iCal file (RFC 5545) of the user's planned focus blocks and task due dates, for import
// into Google Calendar, Outlook or Apple Calendar. Event ids stay the same for the same block or
// task, so importing again updates events instead of adding copies (in apps that support it).

export type ExportBlock = { id: string; title: string; start: Date; end: Date };
export type ExportDue = { taskId: string; title: string; dueDate: string }; // dueDate: local YYYY-MM-DD

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function utcStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

function dateValue(date: string): string {
  return date.replace(/-/g, '');
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Lines longer than 75 bytes are folded: continued on the next line after a space.
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  for (const char of line) {
    if (Buffer.byteLength(current + char, 'utf8') > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
    }
    current += char;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function buildPlanIcs(blocks: ExportBlock[], dues: ExportDue[], now = new Date()): string {
  const stamp = utcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GoalFlow//Plan export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:GoalFlow plan',
  ];
  for (const block of blocks) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:block-${block.id}@goalflow`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${utcStamp(block.start)}`,
      `DTEND:${utcStamp(block.end)}`,
      `SUMMARY:${escapeText(`Focus: ${block.title}`)}`,
      'DESCRIPTION:Focus block planned by GoalFlow.',
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  for (const due of dues) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:due-${due.taskId}@goalflow`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dateValue(due.dueDate)}`,
      `DTEND;VALUE=DATE:${dateValue(nextDay(due.dueDate))}`,
      `SUMMARY:${escapeText(`Due: ${due.title}`)}`,
      'DESCRIPTION:Task due date from GoalFlow.',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
