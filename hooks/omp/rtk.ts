// RTK - Rust Token Killer
// OMP extension: rewrite bash tool calls through `rtk rewrite`.
//
// This is a thin delegating extension. All rewrite logic lives in RTK's Rust
// registry via `rtk rewrite`, which remains the single source of truth.

type BashToolCallEvent = {
  toolName: string;
  input: { command: string };
};

type ExtensionAPI = {
  setLabel(label: string): void;
  on(
    event: "tool_call",
    handler: (
      event: BashToolCallEvent,
    ) => Promise<{ block: true; reason: string } | void> | { block: true; reason: string } | void,
  ): void;
};

type RewriteDecision =
  | { kind: "rewrite"; rewritten: string }
  | { kind: "deny"; reason: string }
  | { kind: "skip" };

function readText(stream: ReadableStream<Uint8Array> | null | undefined, name: string): Promise<string> {
  if (!stream) {
    throw new Error(`rtk rewrite ${name} stream was unavailable`);
  }
  return new Response(stream).text().then((text) => text.trim());
}

async function rewriteWithRtk(command: string): Promise<RewriteDecision> {
  const proc = Bun.spawn(["rtk", "rewrite", command], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    readText(proc.stdout, "stdout"),
    readText(proc.stderr, "stderr"),
  ]);

  switch (exitCode) {
    case 0:
    case 3:
      if (!stdout) {
        return {
          kind: "deny",
          reason: `rtk rewrite exited ${exitCode} without a rewritten command: ${command}`,
        };
      }
      return stdout !== command
        ? { kind: "rewrite", rewritten: stdout }
        : { kind: "skip" };
    case 1:
      return { kind: "skip" };
    case 2:
      return {
        kind: "deny",
        reason: stderr.trim() !== "" ? stderr : `Blocked by RTK policy: ${command}`,
      };
    default:
      return {
        kind: "deny",
        reason: stderr.trim() !== ""
          ? stderr
          : `rtk rewrite exited with unexpected code ${exitCode}: ${command}`,
      };
  }
}

export default function rtkOmpExtension(pi: ExtensionAPI) {
  pi.setLabel("RTK");

  const hasRtk = Boolean(Bun.which("rtk"));

  pi.on("tool_call", async (event) => {
    if (event.toolName !== "bash") {
      return;
    }

    if (!hasRtk) {
      return {
        block: true,
        reason: "RTK OMP extension is installed, but the rtk binary was not found on PATH.",
      };
    }

    const original = event.input.command;
    if (original.trim() === "") {
      return {
        block: true,
        reason: "RTK OMP extension received an empty bash command.",
      };
    }

    try {
      const decision = await rewriteWithRtk(original);
      if (decision.kind === "skip") {
        return;
      }
      if (decision.kind === "deny") {
        return { block: true, reason: decision.reason };
      }

      event.input.command = decision.rewritten;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { block: true, reason: `RTK rewrite failed: ${message}` };
    }
  });
}
