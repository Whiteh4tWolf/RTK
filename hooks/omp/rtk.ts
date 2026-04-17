// RTK - Rust Token Killer
// OMP extension: rewrite bash tool calls through `rtk rewrite`.
//
// This is a thin delegating extension. All rewrite logic lives in RTK's Rust
// registry via `rtk rewrite`, which remains the single source of truth.

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { isToolCallEventType } from "@oh-my-pi/pi-coding-agent";

type RewriteDecision =
  | { kind: "allow"; rewritten: string }
  | { kind: "ask"; rewritten: string }
  | { kind: "deny"; reason: string }
  | { kind: "skip" };

let rtkMissing = false;

async function readText(stream: ReadableStream<Uint8Array> | null | undefined): Promise<string> {
  if (!stream) return "";
  return (await new Response(stream).text()).trim();
}

async function rewriteWithRtk(command: string): Promise<RewriteDecision> {
  if (rtkMissing) {
    return { kind: "skip" };
  }

  try {
    const proc = Bun.spawn(["rtk", "rewrite", command], {
      stdout: "pipe",
      stderr: "pipe",
    });

    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      readText(proc.stdout),
      readText(proc.stderr),
    ]);

    switch (exitCode) {
      case 0:
        return stdout ? { kind: "allow", rewritten: stdout } : { kind: "skip" };
      case 1:
        return { kind: "skip" };
      case 2:
        return {
          kind: "deny",
          reason: stderr || `Blocked by RTK policy: ${command}`,
        };
      case 3:
        return stdout ? { kind: "ask", rewritten: stdout } : { kind: "skip" };
      default:
        return { kind: "skip" };
    }
  } catch {
    rtkMissing = true;
    return { kind: "skip" };
  }
}

export default function rtkOmpExtension(pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (!isToolCallEventType("bash", event)) {
      return;
    }

    const original = event.input.command;
    if (typeof original !== "string" || original.trim() === "") {
      return;
    }

    const decision = await rewriteWithRtk(original);
    if (decision.kind === "skip") {
      return;
    }
    if (decision.kind === "deny") {
      return { block: true, reason: decision.reason };
    }
    if (decision.kind === "allow") {
      event.input.command = decision.rewritten;
      return;
    }

    if (!ctx.hasUI) {
      return {
        block: true,
        reason: `RTK rewrite requires confirmation, but no UI is available. Original: ${original} Rewritten: ${decision.rewritten}`,
      };
    }

    const approved = await ctx.ui.confirm(
      "Allow RTK rewrite?",
      `RTK wants to run the rewritten bash command.\n\nOriginal:\n${original}\n\nRewritten:\n${decision.rewritten}`,
    );
    if (!approved) {
      return {
        block: true,
        reason: `RTK rewrite rejected by user. Original: ${original} Rewritten: ${decision.rewritten}`,
      };
    }

    event.input.command = decision.rewritten;
  });
}
