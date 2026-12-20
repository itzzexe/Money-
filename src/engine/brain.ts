import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import type { Store } from "../db.ts";
import type { Settings } from "../types.ts";

export type Tier = "chat" | "deep";

export interface Task<T> {
  purpose: string;
  tier: Tier;
  system: string;
  prompt: string;
  /** Offline stand-in used by the mock engine. */
  mock: () => T;
  /** Validates and normalises the parsed JSON. Throw to reject. */
  validate: (raw: unknown) => T;
}

export class RateLimited extends Error {}

export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/g, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON object in model output");
  return JSON.parse(cleaned.slice(start, end + 1));
}

export function claudeCliAvailable(): boolean {
  try {
    return spawnSync("claude", ["--version"], { timeout: 10_000 }).status === 0;
  } catch {
    return false;
  }
}

async function runCli(model: string, system: string, prompt: string): Promise<string> {
  // Headless Claude Code uses whatever login the machine has (e.g. a Max subscription).
  // ANTHROPIC_API_KEY is removed so the CLI does not silently switch to API billing.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const args = [
    "-p", "--output-format", "json", "--model", model, "--system-prompt", system,
    "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "",
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: tmpdir(), env });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("claude CLI timed out"));
    }, 240_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let parsed: { result?: string; is_error?: boolean } | undefined;
      try {
        parsed = JSON.parse(out);
      } catch {
        /* fall through */
      }
      const text = parsed?.result ?? "";
      const blob = `${text}\n${err}`;
      if (/usage limit|rate limit|limit reached|resets at/i.test(blob) && (code !== 0 || parsed?.is_error)) {
        return reject(new RateLimited(blob.trim().slice(0, 300)));
      }
      if (code !== 0 || parsed?.is_error || !text) {
        return reject(new Error((blob.trim() || `claude exited with ${code}`).slice(0, 300)));
      }
      resolve(text);
    });
    child.stdin.end(prompt);
  });
}

let apiClient: unknown;
async function runApi(model: string, system: string, prompt: string, tier: Tier): Promise<string> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  apiClient ??= new Anthropic();
  const client = apiClient as InstanceType<typeof Anthropic>;
  try {
    const stream = client.messages.stream({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort: tier === "chat" ? "low" : "medium" },
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("Model declined this request");
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new RateLimited(e.message);
    throw e;
  }
}

/**
 * Routes every model call through one place: picks the engine, enforces the
 * hourly call budget, pauses after a usage limit, and logs each call.
 */
export class Brain {
  pausedUntil = 0;
  lastError = "";
  private store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  get settings(): Settings {
    return this.store.settings();
  }

  callsLastHour(): number {
    return this.store.callsSince(Date.now() - 3600_000);
  }

  /** True when a real model call may be made right now. */
  hasBudget(): boolean {
    const s = this.settings;
    if (s.engine === "mock") return true;
    if (Date.now() < this.pausedUntil) return false;
    return this.callsLastHour() < s.maxCallsPerHour;
  }

  /** `owner` calls come from the person watching (a fate), so they skip the hourly budget but not a usage-limit pause. */
  async run<T>(task: Task<T>, opts: { owner?: boolean } = {}): Promise<T | null> {
    const s = this.settings;
    if (s.engine === "mock") {
      const out = task.validate(task.mock());
      this.store.logCall("mock", "mock", task.purpose, true, 0);
      return out;
    }
    if (opts.owner ? Date.now() < this.pausedUntil : !this.hasBudget()) return null;
    const model =
      s.engine === "claude-cli"
        ? task.tier === "chat" ? s.cliChatModel : s.cliDeepModel
        : task.tier === "chat" ? s.apiChatModel : s.apiDeepModel;
    const started = Date.now();
    try {
      const text =
        s.engine === "claude-cli"
          ? await runCli(model, task.system, task.prompt)
          : await runApi(model, task.system, task.prompt, task.tier);
      const out = task.validate(extractJson(text));
      this.store.logCall(s.engine, model, task.purpose, true, Date.now() - started);
      this.lastError = "";
      return out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.store.logCall(s.engine, model, task.purpose, false, Date.now() - started, msg);
      this.lastError = msg;
      if (e instanceof RateLimited) this.pausedUntil = Date.now() + 30 * 60_000;
      return null;
    }
  }
}
