# Anonymous usage reports

Reporting defaults to off. CLI, Web and Desktop can count completed runs by surface, major and minor release, result and duration range. Web and Desktop also count provider creation and edit outcomes. Local [execution traces](telemetry.md) are separate and never used as report input.

## Configuration

To opt in, set both process environment variables before starting Loop. Use a trusted analytics service that implements the guest protocol. The example origin is a placeholder.

```sh
export LOOP_ANALYTICS=1
export LOOP_ANALYTICS_ORIGIN=https://metrics.example.org
```

Use a canonical HTTPS origin with no path, credentials, query or trailing slash. HTTP is accepted only for local development on localhost or IPv4 loopback. The launcher ignores analytics opt-in and origin values added by a project's environment file. To withdraw, unset either variable or set DO_NOT_TRACK=1 and restart the application. This stops future reports. Previously aggregated counts remain subject to service retention.

## SDK and delivery

SDK sessions default to no reports even when the environment is configured. The host must also pass `analyticsSurface` as `cli`, `web` or `desktop` to [createAgentSession](sdk.md). The exported `reportProviderSave(surface, action, result)` helper accepts web or desktop, create or edit, and saved, invalid or failed. It observes the same environment settings.

Each summary contains a random batch ID and a count of one. Run results are success, error or cancelled. Duration boundaries are 5, 30 and 120 seconds. Reports exclude prompts, paths, tools, provider details, error text and user or session identifiers. The network service sees the source address for rate limiting. The service keeps batch digests for 24 hours and daily totals for 90 days.

The client posts the summary to `/v1/guest/app` for a 60-second batch credential and sends the same bytes to `/v1/app`. The credential stays in memory. Reports are best effort with a shared 2.5-second timeout. Failure, rejection or process exit can lose a report. There is no persistent queue or automatic retry.

[Implementation](../core/analytics.ts) · [Tests](../core/analytics.test.ts)
