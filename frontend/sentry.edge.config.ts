import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  tracesSampleRate: 0,
  sendDefaultPii: false,
  // Drop request context, form values, breadcrumbs, and exception messages.
  beforeSend: ({ event_id, timestamp, level, environment, release }) => ({
    type: undefined, event_id, timestamp, level, environment, release, message: "Application error",
  }),

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});
