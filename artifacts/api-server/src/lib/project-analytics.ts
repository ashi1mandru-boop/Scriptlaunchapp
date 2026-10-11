import type { ProjectAnalytics } from "@workspace/api-zod";
import { ownerKey, ProjectError, projectDatabase } from "./projects";

const DAY = 86_400_000;
export interface AnalyticsRange { startDate: string; endDate: string; timeZone: string; start: number; end: number }

export function analyticsRange(startDate?: unknown, endDate?: unknown, zone?: unknown, now = new Date()): AnalyticsRange {
  const timeZone = zone === undefined ? "UTC" : zone;
  if (typeof timeZone !== "string" || !timeZone || timeZone.length > 100) throw new ProjectError(400, "Choose a valid IANA timezone.");
  let today: string;
  try {
    const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    today = ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)!.value).join("-");
  } catch { throw new ProjectError(400, "Choose a valid IANA timezone."); }
  function parse(input: unknown, field: string) {
    const date = input === undefined ? today : input;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ProjectError(400, `${field} must be a valid date in YYYY-MM-DD format.`);
    const value = Date.parse(`${date}T00:00:00.000Z`);
    if (!Number.isFinite(value) || value < Date.parse("0001-01-01T00:00:00Z") || new Date(value).toISOString().slice(0, 10) !== date) {
      throw new ProjectError(400, `${field} must be a valid calendar date.`);
    }
    return { date, value };
  }
  const from = parse(startDate, "From Date"), to = parse(endDate, "To Date");
  if (from.value > to.value) throw new ProjectError(400, "From Date must be on or before To Date.");
  if ((to.value - from.value) / DAY + 1 > 3660) throw new ProjectError(400, "Choose a date range of at most 3,660 days (about 10 years).");
  return { startDate: from.date, endDate: to.date, timeZone, start: from.value, end: to.value };
}

export function analyticsPipeline(owner: string, range: AnalyticsRange) {
  // Indexable UTC halo covers all IANA offsets/DST. Exact calendar filtering
  // follows timezone conversion, so end-date late-night records are included.
  return [
    { $match: { owner: ownerKey(owner), createdAt: { $gte: new Date(range.start - DAY), $lt: new Date(range.end + 2 * DAY) } } },
    { $project: { day: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: range.timeZone } } } },
    { $match: { day: { $gte: range.startDate, $lte: range.endDate } } },
    { $group: { _id: "$day", count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ];
}

export function fillAnalyticsDays(range: AnalyticsRange, rows: { _id: string; count: number }[]): ProjectAnalytics {
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  const daily: ProjectAnalytics["daily"] = [];
  for (let day = range.start; day <= range.end; day += DAY) {
    const date = new Date(day).toISOString().slice(0, 10);
    daily.push({ date, count: counts.get(date) ?? 0 });
  }
  return { startDate: range.startDate, endDate: range.endDate, timeZone: range.timeZone, totalCreations: daily.reduce((sum, day) => sum + day.count, 0), daily };
}

export async function getOwnedProjectAnalytics(owner: string, range: AnalyticsRange) {
  const { projects } = await projectDatabase();
  const rows = await projects.aggregate<{ _id: string; count: number }>(analyticsPipeline(owner, range), { maxTimeMS: 10000 }).toArray();
  return fillAnalyticsDays(range, rows);
}
