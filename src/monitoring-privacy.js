const errorTypes = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError']);
const sourcePaths = new Set(['/', '/index.html', '/assets/monitoring.js']);

// Build a fresh allowlisted event. Error messages can contain case imports,
// names, or chat text, so do not send them, even for built-in error types.
export function scrubErrorEvent(event, origin) {
  const values = (event.exception?.values || []).flatMap((exception) => {
    const frames = (exception.stacktrace?.frames || []).flatMap((frame) => {
      try {
        const url = new URL(frame.filename, origin);
        if (url.origin !== origin || !sourcePaths.has(url.pathname)) return [];
        const clean = { filename: url.pathname === '/' ? '/index.html' : url.pathname };
        if (Number.isSafeInteger(frame.lineno) && frame.lineno > 0) clean.lineno = frame.lineno;
        if (Number.isSafeInteger(frame.colno) && frame.colno > 0) clean.colno = frame.colno;
        return [clean];
      } catch {
        return [];
      }
    });
    if (!frames.length) return [];
    return [{
      type: errorTypes.has(exception.type) ? exception.type : 'Error',
      value: 'Application error (details withheld for privacy)',
      stacktrace: { frames },
    }];
  });
  // Ignore third-party/extension errors and messages without an app stack.
  if (!values.length) return null;
  return {
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: 'javascript',
    level: 'error',
    environment: event.environment,
    release: event.release,
    exception: { values },
  };
}
