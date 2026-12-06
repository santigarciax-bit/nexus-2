# Safe implementation roadmap

Planning only: these capabilities are not implemented yet.

1. **Harden the shell.** Add typed routes, app-wide error handling, and accessible keyboard navigation. Keep demo data visibly identified.
2. **Define providers.** Add Rust request/response types, mock adapters, timeouts, cancellation, and bounded response sizes. Gemini is primary; OpenAI is secondary. Never send secrets to React.
3. **Store credentials safely.** Review a maintained OS credential-vault integration for all platforms. Implement save, test, replace, and delete flows. Do not log credentials or headers.
4. **Connect providers incrementally.** Document data sent to each provider, handle errors/rate limits, and make provider switching and fallback behavior visible.
5. **Add memory with user control.** Use a local database with migrations, search, export, deletion, and retention controls.
6. **Implement missions and agents.** Begin with user-started tasks, visible status, cancellation, and narrow permissions. Require approval before filesystem, network, or command execution.
7. **Add voice and monitoring.** Request microphone access only when needed. Label sampled values and avoid unnecessary process details.
8. **Harden and package.** Review Tauri capabilities and CSP, validate external links, audit dependencies, build on Windows/macOS/Linux, and sign release bundles.

## Current status

Only the dashboard UI and a sample prompt notice are implemented. Provider integrations, agents, missions, live monitoring, memory, and voice shown in the design are illustrative. No API calls, credential access, telemetry, or background tasks are implemented.
