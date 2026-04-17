# Oh My Pi Hooks

> Part of [`hooks/`](../README.md) — see also [`src/hooks/`](../../src/hooks/README.md) for installation code

## Specifics

- TypeScript extension module, not a shell hook or rules file
- Installs to `./.omp/extensions/rtk.ts` with `rtk init --agent omp`, or to `~/.omp/agent/extensions/rtk.ts` with `rtk init -g --agent omp`
- Intercepts OMP `tool_call` events for the `bash` tool and delegates rewrite decisions to `rtk rewrite`
- Auto-rewrites supported commands without prompting; RTK deny verdicts still block execution
- Startup check: if `rtk` is not on `PATH` when the extension loads, it registers no handler and stays silent (no per-call spawn cost)
- Requires Bun runtime (uses `Bun.which` and `Bun.spawn`); OMP currently ships with Bun
- Multi-extension chaining: OMP dispatches `tool_call` handlers sequentially. If another extension also listens on `tool_call`, downstream handlers will observe the RTK-rewritten `event.input.command`, not the original
