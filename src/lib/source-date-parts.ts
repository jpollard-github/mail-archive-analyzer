import type { MessageTimestamp } from '../model/message-metadata.js';
import type { SourceDateParts } from '../model/activity-summary.js';

const SOURCE_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month - 1] ?? 0;
}

export function parseSourceDateParts(timestamp: MessageTimestamp): SourceDateParts | undefined {
  const match = SOURCE_TIMESTAMP_PATTERN.exec(timestamp.value.trim());
  if (match === null) return undefined;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offsetText] = match;
  if (yearText === undefined || monthText === undefined || dayText === undefined) return undefined;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return undefined;

  const hasOffset = offsetText !== undefined;
  if ((timestamp.timezone === 'explicit-offset') !== hasOffset) return undefined;
  const result: SourceDateParts = { year, month, day, timezone: timestamp.timezone };
  if (hourText !== undefined || minuteText !== undefined || secondText !== undefined) {
    if (hourText === undefined || minuteText === undefined) return undefined;
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = secondText === undefined ? undefined : Number(secondText);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
    if (second !== undefined && (second < 0 || second > 59)) return undefined;
    result.hour = hour;
    result.minute = minute;
    if (second !== undefined) result.second = second;
  }
  return result;
}

