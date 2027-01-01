"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, supabase } from "@/app/lib/api/core";
import { InlineSpinner } from "@/components/layout/SharedLayouts";

const windows = [7, 30, 90] as const;
type WindowDays = (typeof windows)[number];

type UsageSummary = {
  generated_at: string;
  coverage_started_at: string | null;
  totals: {
    actions: number;
    successful_actions: number;
    failed_actions: number;
    throttled_actions: number;
    interrupted_actions: number;
    successful_fallbacks: number;
    attempts: number;
    failed_attempts: number;
    throttled_attempts: number;
    priced_attempts: number;
    reported_usage_attempts: number;
    legacy_attempts: number;
    first_token_p50_ms: number | null;
    first_token_p95_ms: number | null;
    latency_p50_ms: number | null;
    latency_p95_ms: number | null;
  };
  by_feature: { feature: string; actions: number }[];
  by_provider: {
    provider: string;
    model: string;
    attempts: number;
    failures: number;
    throttles: number;
    successful_fallbacks: number;
  }[];
  daily: { day: string; estimated_cost_usd: number | null; unpriced_attempts: number }[];
  monthly: { month_start: string; charged_tokens: number; reserved_tokens: number };
  recent_errors: { request_id: string | null; code: string }[];
  monthly_token_budget: number;
};

const number = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});
const monthYear = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const cardClass = "min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5";
const tableClass = "w-full tabular-nums text-left text-sm [&_th]:font-semibold [&_td]:py-2 [&_th]:pb-2 [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4";
const rowClass = "border-t border-border";

function formatLatency(ms: number | null) {
  return ms === null ? "Unavailable" : `${number.format(ms)} ms`;
}

function UsageMetrics({ summary }: { summary: UsageSummary }) {
  const { totals, monthly, monthly_token_budget: budget } = summary;
  const currentConsumption = monthly.charged_tokens + monthly.reserved_tokens;
  const fallbackShare = totals.successful_actions > 0
    ? percent.format(totals.successful_fallbacks / totals.successful_actions)
    : "Unavailable";
  const maxCost = Math.max(...summary.daily.map((day) => day.estimated_cost_usd ?? 0));
  const pricedDayCount = summary.daily.filter((day) => (day.estimated_cost_usd ?? 0) > 0).length;
  const metrics = [
    { label: "Tracked actions", value: number.format(totals.actions), note: `${number.format(totals.successful_actions)} succeeded` },
    { label: "Successful fallback share", value: fallbackShare, note: `${number.format(totals.successful_fallbacks)} successful actions used a fallback` },
    { label: "Failures", value: number.format(totals.failed_actions), note: `${number.format(totals.failed_attempts)} failed attempts Â· ${number.format(totals.interrupted_actions)} interrupted or cancelled actions` },
    { label: "Throttled actions", value: number.format(totals.throttled_actions), note: `${number.format(totals.throttled_attempts)} throttled attempts` },
  ];

  return (
    <>
      <div className={cardClass}>
        <h3 className="font-bold">{monthYear.format(new Date(monthly.month_start))} token consumption (UTC)</h3>
        <p className="mt-2 text-xl font-bold">
          {number.format(currentConsumption)} / {number.format(budget)} tokens
        </p>
        <p className="mt-1 text-sm text-muted">
          {number.format(monthly.charged_tokens)} charged Â· {number.format(monthly.reserved_tokens)} reserved
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {metrics.map(({ label, value, note }) => (
          <div key={label} className="min-w-0 rounded-2xl border border-border bg-surface p-3 wrap-anywhere sm:p-5">
            <h3 className="text-sm font-semibold text-muted">{label}</h3>
            <p className="mt-1 text-lg font-bold tabular-nums sm:mt-2 sm:text-xl">{value}</p>
            <p className="mt-1 text-xs text-muted">{note}</p>
          </div>
        ))}
      </div>

      {totals.legacy_attempts > 0 && (
        <p className="text-sm text-muted">
          {number.format(totals.legacy_attempts)} older records are included in attempt counts.
          Action metrics cover linked requests
          {summary.coverage_started_at ? ` recorded since ${summary.coverage_started_at.slice(0, 10)} UTC.` : "."}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <div className={cardClass}>
          <h3 className="mb-3 font-bold">Actions by feature</h3>
          {summary.by_feature.length === 0 ? (
            <p className="text-sm text-muted">No tracked actions in this window.</p>
          ) : (
            <dl className="divide-y divide-border">
              {summary.by_feature.map(({ feature, actions }) => (
                <div key={feature} className="flex justify-between gap-4 py-2 text-sm">
                  <dt className="capitalize">{feature.replaceAll("_", " ")}</dt>
                  <dd className="tabular-nums">{number.format(actions)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className={cardClass}>
          <h3 className="font-bold">Successful action latency</h3>
          <p className="mb-3 text-sm text-muted">Percentiles for actions with a recorded duration.</p>
          <div className="overflow-x-auto" tabIndex={0} aria-label="Successful action latency, scrollable">
            <table className={tableClass} aria-label="Successful action latency">
              <thead><tr><th scope="col">Measurement</th><th scope="col">p50</th><th scope="col">p95</th></tr></thead>
              <tbody className="tabular-nums">
                <tr className={rowClass}>
                  <th scope="row">First token</th>
                  <td>{formatLatency(totals.first_token_p50_ms)}</td>
                  <td>{formatLatency(totals.first_token_p95_ms)}</td>
                </tr>
                <tr className={rowClass}>
                  <th scope="row">End to end</th>
                  <td>{formatLatency(totals.latency_p50_ms)}</td>
                  <td>{formatLatency(totals.latency_p95_ms)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className={cardClass}>
        <h3 className="mb-3 font-bold">Provider attempts by model</h3>
        {summary.by_provider.length === 0 ? (
          <p className="text-sm text-muted">No provider attempts in this window.</p>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} aria-label="Provider attempts by model, scrollable">
            <table className={tableClass} aria-label="Provider attempts by model">
              <thead>
                <tr>
                  <th scope="col">Provider and model</th><th scope="col">Attempts</th>
                  <th scope="col">Failures</th><th scope="col">Throttles</th>
                  <th scope="col">Successful fallback attempts</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {summary.by_provider.map((model) => (
                  <tr key={`${model.provider}:${model.model}`} className={rowClass}>
                    <td className="break-all">{model.provider} / {model.model}</td>
                    <td>{number.format(model.attempts)}</td>
                    <td>{number.format(model.failures)}</td>
                    <td>{number.format(model.throttles)}</td>
                    <td>{number.format(model.successful_fallbacks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={cardClass}>
        <h3 className="font-bold">Daily estimated cost (USD)</h3>
        <p className="mb-3 text-sm text-muted">
          {number.format(totals.priced_attempts)} of {number.format(totals.attempts)} attempts have a cost estimate.
          {" "}{number.format(totals.reported_usage_attempts)} attempts have provider-reported usage.
        </p>
        <div className="custom-scrollbar max-h-72 overflow-auto" tabIndex={0} aria-label="Daily estimated cost, scrollable">
          <table className={tableClass} aria-label="Daily estimated cost">
            <thead className="sticky top-0 bg-surface">
              <tr><th scope="col">UTC date</th><th scope="col">Known estimate</th><th scope="col">Unpriced attempts</th></tr>
            </thead>
            <tbody className="tabular-nums">
              {[...summary.daily].reverse().map(({ day, estimated_cost_usd: cost, unpriced_attempts: unpriced }) => (
                <tr key={day} className={rowClass}>
                  <td className="whitespace-nowrap">{day}</td>
                  <td>
                    {cost === null ? (unpriced > 0 ? "Unavailable" : "No attempts") : usd.format(cost)}
                    {pricedDayCount >= 2 && cost !== null && maxCost > 0 && (
                      <div className="mt-1 h-1 max-w-[160px] rounded bg-surface-hover" aria-hidden="true">
                        <div className="h-full rounded bg-muted" style={{ width: `${cost / maxCost * 100}%` }} />
                      </div>
                    )}
                  </td>
                  <td>{number.format(unpriced)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={cardClass}>
        <h3 className="mb-3 font-bold">Recent provider errors</h3>
        {summary.recent_errors.length === 0 ? (
          <p className="text-sm text-muted">No provider errors in this window.</p>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} aria-label="Recent provider errors, scrollable">
            <table className={tableClass} aria-label="Recent provider errors">
              <thead><tr><th scope="col">Code</th><th scope="col">Request ID</th></tr></thead>
              <tbody>
                {summary.recent_errors.map(({ request_id, code }, index) => (
                  <tr key={`${request_id}:${code}:${index}`} className={rowClass}>
                    <td className="font-mono break-all">{code}</td>
                    <td className="font-mono break-all">{request_id ?? "Unavailable"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

export default function AiUsagePanel() {
  const [days, setDays] = useState<WindowDays>(30);
  const [owner, setOwner] = useState<string | null>();

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setOwner(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  const usage = useQuery({
    queryKey: ["admin-ai-analytics", owner, days],
    enabled: Boolean(owner),
    gcTime: 0,
    networkMode: "always",
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await api.post<UsageSummary>("/api/v1/admin/analytics/ai", { days }, { signal });
      return data;
    },
  });

  const unavailable = owner === null || usage.isError;
  return (
    <section aria-labelledby="ai-analytics" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ai-analytics" className="text-xl font-medium text-foreground">AI usage</h2>
          <p className="text-sm text-muted">The selected window includes today (UTC).</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          Date range
          <select
            className="rounded-xl border border-border bg-surface px-3 py-2 text-foreground"
            value={days}
            onChange={(event) => setDays(Number(event.target.value) as WindowDays)}
          >
            {windows.map((window) => <option key={window} value={window}>Last {window} days</option>)}
          </select>
        </label>
      </div>
      {unavailable ? (
        <div className={cardClass} role="status">
          <p className="font-semibold">AI usage analytics are unavailable.</p>
          {owner && (
            <button
              type="button"
              className="mt-2 text-sm font-semibold text-primary hover:underline"
              disabled={usage.isFetching}
              onClick={() => void usage.refetch()}
            >
              Retry
            </button>
          )}
        </div>
      ) : usage.data ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Updated <time dateTime={usage.data.generated_at}>
                {new Date(usage.data.generated_at).toLocaleString()}
              </time>
            </p>
            <button
              type="button"
              className="text-sm font-semibold text-primary hover:underline"
              disabled={usage.isFetching}
              onClick={() => void usage.refetch()}
            >
              Refresh
            </button>
          </div>
          <UsageMetrics summary={usage.data} />
        </>
      ) : (
        <div className={cardClass}><InlineSpinner label="Loading AI usage..." size={18} /></div>
      )}
    </section>
  );
}
