// Do not surface old preview fixtures that may already be stored in Redis.
export function isLiveRecord(row) {
  return Boolean(row && !row.is_sample && !row.is_demo &&
    !/^SAMPLE[-_]/i.test(String(row.id || '')) &&
    !/^\[(?:SAMPLE|DEMO)(?: PREVIEW)?\]/i.test(String(row.summary || '')));
}
