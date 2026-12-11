// One event as an iCalendar (.ics) file, so members can add it to Google, Apple or Outlook calendars.
type CalEvent = { id: string; title: string; at: number; place: string; link: string; detail: string };

/** Events carry only a start time, so the entry runs one hour. */
const LENGTH = 3600_000;

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// shortcut: folds by characters, not octets; fine for ASCII, a long non-ASCII line may exceed 75 bytes (clients accept it).
const fold = (line: string) => line.match(/^.{1,75}|.{1,74}/g)!.join("\r\n ");

export function eventIcs(e: CalEvent, now = Date.now()): string {
  const description = [e.detail, e.link].filter(Boolean).join("\n\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Light Dunes//Events//EN",
    "BEGIN:VEVENT",
    `UID:${e.id}@lightdunes`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(e.at)}`,
    `DTEND:${stamp(e.at + LENGTH)}`,
    `SUMMARY:${text(e.title)}`,
    e.place && `LOCATION:${text(e.place)}`,
    e.link && `URL:${e.link}`,
    description && `DESCRIPTION:${text(description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean) as string[];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Saves the event as a file the browser hands to the calendar app. */
export function downloadIcs(e: CalEvent) {
  const url = URL.createObjectURL(new Blob([eventIcs(e)], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${e.title.replace(/[^\w -]+/g, "").trim().slice(0, 60) || "event"}.ics`;
  a.click();
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
