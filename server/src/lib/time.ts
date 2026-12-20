/** Local date (YYYY-MM-DD) in Asia/Jerusalem for a given instant. */
export function israelDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * ArcGIS date fields are epoch milliseconds. XPLAN dates are calendar dates stored
 * either as 00:00Z or as local midnight in UTC (21:00Z/22:00Z the day before).
 * Reading the instant in Asia/Jerusalem gives the intended calendar day in both cases.
 */
export function arcgisDateToIsraelDate(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  return israelDate(new Date(ms));
}
