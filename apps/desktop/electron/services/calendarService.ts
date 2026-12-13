import { spawn } from "node:child_process";
import { ZaruError, type CalendarEvent } from "@zaru/shared";

const calendarScript = String.raw`
const Calendar = Application("Calendar");
const start = new Date();
start.setHours(0, 0, 0, 0);
const end = new Date(start);
end.setDate(end.getDate() + 1);
const output = [];
for (const calendar of Calendar.calendars()) {
  const calendarName = calendar.name();
  for (const event of calendar.events()) {
    const eventStart = event.startDate();
    if (eventStart < start || eventStart >= end) continue;
    output.push({
      id: String(event.uid()),
      title: String(event.summary()),
      calendar: String(calendarName),
      startAt: eventStart.toISOString(),
      endAt: event.endDate().toISOString(),
      allDay: Boolean(event.alldayEvent())
    });
  }
}
JSON.stringify(output.sort((a, b) => a.startAt.localeCompare(b.startAt)));
`;

export async function listTodayCalendarEvents(): Promise<CalendarEvent[]> {
  if (process.platform !== "darwin") return [];
  const output = await runProcess("osascript", ["-l", "JavaScript", "-e", calendarScript]);
  try {
    const value = JSON.parse(output) as CalendarEvent[];
    return value.filter((event) => event.title && event.startAt && event.endAt);
  } catch {
    throw new ZaruError("PLATFORM_UNSUPPORTED", "Calendar returned an unreadable response.");
  }
}

function runProcess(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve(stdout.trim());
      else
        reject(new ZaruError("PERMISSION_DENIED", stderr.trim() || "Calendar access was denied."));
    });
  });
}
