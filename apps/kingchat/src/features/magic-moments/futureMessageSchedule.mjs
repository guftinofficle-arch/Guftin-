export function parseFutureMessageSchedule(dateValue, timeValue, now = new Date()) {
  const date = String(dateValue ?? '').trim();
  const time = String(timeValue ?? '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);

  if (!dateMatch) throw new Error('Enter the delivery date as YYYY-MM-DD.');
  if (!timeMatch) throw new Error('Enter the delivery time as HH:MM using the 24-hour clock.');

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  if (year < 2000 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error('Enter a valid delivery date.');
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error('Enter a valid delivery time between 00:00 and 23:59.');
  }

  // Build the value in the device's local timezone, then reject rollover/DST gaps.
  const scheduledAt = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    scheduledAt.getFullYear() !== year ||
    scheduledAt.getMonth() !== month - 1 ||
    scheduledAt.getDate() !== day ||
    scheduledAt.getHours() !== hour ||
    scheduledAt.getMinutes() !== minute
  ) {
    throw new Error('That date or time is not valid in your device timezone.');
  }

  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('The current device time is unavailable. Please try again.');
  }
  if (scheduledAt.getTime() <= now.getTime()) {
    throw new Error('Choose a delivery date and time in the future.');
  }
  return scheduledAt;
}
