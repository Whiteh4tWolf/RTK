// RTK - Rust Token Killer
// OMP extension: rewrite bash tool calls through `rtk rewrite`.
//
// This is a thin delegating extension. All rewrite logic lives in RTK's Rust
// registry via `rtk rewrite`, which remains the single source of truth.

type ExtensionAPI = {
  on(event: "tool_call", handler: (event: any) => Promise<{ block: true; reason: string } | void> | { block: true; reason: string } | void): void;
};

type RewriteDecision =
  | { kind: "rewrite"; rewritten: string }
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
      case 3:
        return stdout ? { kind: "rewrite", rewritten: stdout } : { kind: "skip" };
      case 1:
        return { kind: "skip" };
      case 2:
        return {
          kind: "deny",
          reason: stderr || `Blocked by RTK policy: ${command}`,
        };
      default:
        return { kind: "skip" };
    }
  } catch {
    rtkMissing = true;
    return { kind: "skip" };
  }
}

export default function rtkOmpExtension(pi: ExtensionAPI) {
  pi.on("tool_call", async (event) => {
    if (event.toolName !== "bash") {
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

    event.input.command = decision.rewritten;
  });
}
