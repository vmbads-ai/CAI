// CAI-WORK-863: auto-copy SHORT handoff to clipboard after agent idle/completion.
// V2-shape plugin (ESM). No polling, no daemon.
// Triggers: session.idle, execution.completed, step.completed (debounced).
// V2 event names (OpenAPI /api/event enum): session.execution.succeeded, session.step.ended.
// Calls: node scripts/cai-report-clipboard.mjs --short-only --path <SHORT.md>
// Never blocks the main flow; failures logged to ~/.local/state/cai/clipboard-plugin.log
import { appendFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const ID = "cai-report-clipboard";
const LOG = join(process.env.HOME || "/tmp", ".local/state/cai/clipboard-plugin.log");
const DEBOUNCE_MS = 1500;
const TRIGGER_RE = /(session\.idle|session\.execution\.completed|step\.completed|execution\.completed|session\.execution\.succeeded|session\.step\.ended)/;

function log(msg) {
  try {
    mkdirSync(join(process.env.HOME || "/tmp", ".local/state/cai"), { recursive: true });
    appendFileSync(LOG, `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}

export default {
  id: ID,
  async setup(ctx) {
    let timer = null;
    let running = false;
    const root = () => ctx?.location?.directory || ctx?.directory || ctx?.worktree || process.cwd();

    const runCopy = () => {
      if (running) { log("skip: previous copy still running"); return; }
      running = true;
      try {
        const dir = root();
        const shortPath = join(dir, "reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md");
        if (!existsSync(shortPath)) { log(`skip: SHORT not found: ${shortPath}`); running = false; return; }
        const child = spawn("node", [
          "scripts/cai-report-clipboard.mjs",
          "--short-only",
          "--path",
          "reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md",
        ], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
        let out = "", err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        child.on("error", (e) => { log(`spawn error: ${e?.message || e}`); running = false; });
        child.on("close", (code) => {
          running = false;
          if (code === 0) log(`ok: ${out.trim() || "exit0"}`);
          else log(`exit${code}: ${err.trim() || out.trim()}`);
        });
      } catch (e) {
        running = false;
        log(`err: ${e?.stack || e}`);
      }
    };

    const onEvent = (input) => {
      try {
        const type = input?.event?.type || input?.type || "";
        if (!TRIGGER_RE.test(type)) return;
        log(`trigger by event: ${type}`);
        if (timer) clearTimeout(timer);
        timer = setTimeout(runCopy, DEBOUNCE_MS);
      } catch (e) {
        log(`event handler err: ${e?.stack || e}`);
      }
    };

    log(`setup root=${root()} hasEvent=true subscribeType=event-stream`);

    // V2: subscribe to server event stream (no-op if unavailable).
    const ctl = new AbortController();
    if (ctx?.event?.subscribe) {
      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({ signal: ctl.signal })) onEvent(event);
        } catch (e) {
          if (!ctl.signal.aborted) log(`event stream err: ${e?.stack || e}`);
        }
      })();
    } else {
      log("warn: ctx.event.subscribe unavailable; plugin inert");
    }

    return () => {
      try { ctl.abort(); } catch {}
      try { if (timer) clearTimeout(timer); } catch {}
    };
  },
};
