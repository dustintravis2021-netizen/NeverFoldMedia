import { browserApiErrorsIntegration, dedupeIntegration, globalHandlersIntegration, init } from '@sentry/browser';
import { scrubErrorEvent } from './monitoring-privacy.js';

// Only the public browser DSN is bundled. No server API keys or auth tokens.
const dsn = __SENTRY_PUBLIC_DSN__;
if (dsn) {
  try {
    init({
      dsn,
      environment: __DEPLOYMENT_ENV__,
      release: __DEPLOYMENT_RELEASE__,
      // Explicitly opt in to error handlers only: no session, console, HTTP,
      // breadcrumb, replay, profiling, tracing, or DOM collection integrations.
      defaultIntegrations: false,
      integrations: [globalHandlersIntegration(), browserApiErrorsIntegration(), dedupeIntegration()],
      sendClientReports: false,
      maxBreadcrumbs: 0,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        graphQL: { document: false, variables: false },
        genAI: { inputs: false, outputs: false },
        mcp: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
        frameContextLines: 0,
      },
      transportOptions: {
        fetchOptions: { referrerPolicy: 'no-referrer', credentials: 'omit' },
      },
      beforeSend: (event) => scrubErrorEvent(event, window.location.origin),
    });
  } catch {
    // Monitoring must never stop the page or Case Locker from working.
  }
}
