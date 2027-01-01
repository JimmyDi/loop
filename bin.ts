#!/usr/bin/env node
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

try {
  // A project's .env must not opt a user in or select a reporting endpoint.
  const inherited = ["LOOP_ANALYTICS", "LOOP_ANALYTICS_ORIGIN"].filter(
    (name) => process.env[name] === undefined,
  );
  loadEnvFile();
  for (const name of inherited) delete process.env[name];
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === "web") {
    const { main } = await import("@loop/web-ui");
    const development = args.includes("--dev");
    await main(
      args.filter((arg) => arg !== "--dev"),
      {
        development,
        assetsDir: development ? undefined : fileURLToPath(new URL("./web/", import.meta.url)),
      },
    );
  } else {
    const { main } = await import("@loop/coding-agent/cli");
    process.exitCode = await main(process.argv.slice(2));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
