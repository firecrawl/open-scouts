import { execFileSync } from "node:child_process";
import { defineConfig, devices } from "@playwright/test";

// Read local Supabase connection info from `supabase status -o json`
// (keys: API_URL, ANON_KEY, SERVICE_ROLE_KEY).
function supabaseStatus(key: string): string {
  const cli = (process.env.SUPABASE_CLI ?? "supabase").split(" ");
  try {
    const out = execFileSync(
      cli[0],
      [...cli.slice(1), "status", "-o", "json"],
      {
        encoding: "utf8",
      },
    );
    const value = JSON.parse(out)[key];
    if (!value) throw new Error(`missing key ${key}`);
    return value;
  } catch (err) {
    throw new Error(
      `Start the local Supabase stack first (supabase start): ${(err as Error).message}`,
    );
  }
}

export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL: "http://localhost:3000",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "bun run dev",
    url: "http://localhost:3000/login",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      NEXT_PUBLIC_MOCK_OAUTH: "true",
      NEXT_PUBLIC_SUPABASE_URL: supabaseStatus("API_URL"),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: supabaseStatus("ANON_KEY"),
      SUPABASE_SERVICE_ROLE_KEY: supabaseStatus("SERVICE_ROLE_KEY"),
    },
  },
});
