# Security policy

DSH Workflow Canvas is a planning kernel plus a skill-pack loader. It is not an operating-system sandbox. The controls below are the ones the code actually enforces. A pack script still runs as a normal child process of the host.

## Workspace jail

`resolveWorkspacePath` in `src/runtime/worker-tools.js` is the path check for workspace reads, writes, image reads, and published artifacts.

- The workspace root must be an absolute path and must not be the filesystem root.
- The walk uses `realpath`. A symlink is rejected, including a link whose target does not exist yet.
- `..`, a drive-letter path, and an absolute path outside the workspace are rejected.
- `.ai-theater`, `.git`, and `node_modules` are protected. A path that enters any of them is rejected, whether it is a relative segment or the real target of a link.

`read_file` pages UTF-8 text (default 8,000 bytes, maximum 16,000). That limit is a read bound, not a secret scanner. Lead `read`, `read_image`, `glob`, and `grep` also refuse paths outside the workspace and refuse the `.ai-theater` store (`theaterToolDenial` in `src/logic.js`).

## Lead and child sessions

The theater lead and a connected child are different sessions. The lead's tool allowlist is `LEAD_TOOL_ALLOW` in `src/runtime/lead-tools.js`:

`theater_canvas`, `read`, `read_image`, `glob`, `grep`, `skill`, `todo_write`, `exit_plan_mode`, `ask_user_question`.

Anything else is denied for the lead, including file writes, shell, `edit_node`, and spawning another agent. The denial is a tool-call policy. It assumes the host's implementations of the allowed tools are trustworthy. It is not a proof about arbitrary plugin code.

Children receive the canvas worker tools their role lists. They do not inherit the lead's planning session, and the lead does not gain their production tools by being in the same conversation. A child session is rejected on lead-control RPCs with `canvas-lead-required`. That covers graph mutation, import and export, generation, project claim, and lead messaging. `isChildSession` in `src/service.js` is what those handlers consult.

## Review roles

The built-in `reviewer` role can call `edit_node`, `git_read`, `glob`, `read_file`, `read_image`, and `run_skill_script`. It cannot call `write_file`. `edit_node` still changes canvas node content. `run_skill_script` runs a pack or skill script, and that script can write inside the workspace if its author wrote it to do so.

The built-in `runner` role can run checks and skill scripts and cannot call `write_file`. The `developer` role is the one that includes `write_file`. Pack roles may only narrow the base role's tool list (`src/canvas/graph-types.js`); they cannot grant a tool the base role does not have.

## skill-script

`executeSkillScriptNode` in `src/runtime/skill-script-executor.js` launches a script only after `resolvePackScript` or `resolveSkillScript` resolves it.

- The script file must be a real file under that pack's or skill's `scripts/` directory.
- The name must match the script filename pattern, and every path component must be a non-symlink.
- `timeoutSec` must be an integer from 5 to 1800. The executor clamps to that range and defaults to 90 seconds. On timeout it kills the process group.
- Stdout is capped at 1 MB and stderr at 32 KB.
- The child cwd is the workspace. `NODE_TEST_*` variables are removed from its environment. Other host environment variables are still visible, so do not put secrets in the server environment if an untrusted pack can run.

This is a launch-path and timeout jail. It is not a container, seccomp profile, or network deny rule.

## Secrets

Do not commit credentials. The media pack reads them from the workspace at runtime:

| File | Read by | Used for |
| --- | --- | --- |
| `.media-gateway.json` | `packs/media-studio/scripts/gateway_client.mjs` | `baseUrl` and `apiKey`, when `MEDIA_GATEWAY_URL` and `MEDIA_GATEWAY_KEY` are unset |
| `.shot-qa.json` | `packs/media-studio/scripts/shot_visual_qa.mjs` | Visual QA endpoint, key, and model |

`.gitignore` ignores `node_modules/`, `*.tmp`, `.ai-theater/`, `.media-gateway.json`, `.shot-qa.json`, `.env`, and `.env.*` except `.env.example`. `scripts/check-repo-hygiene.mjs` rejects those paths, and other tracked secret or runtime files, if they are committed. Prefer the environment variables over a file when the host lets you set them. Never put keys in `canvas.json`, Graphdown, a Python DSL file, or an orchestration export.

## Reporting a vulnerability

Please do not file a public issue that includes an exploit, a credential, or a private workspace dump.

Report privately through [GitHub Private Vulnerability Reporting](https://github.com/Xunflash/dsh-workflow-canvas/security/advisories/new). Include:

- the affected revision
- the file and symbol, such as `resolveWorkspacePath` or `executeSkillScriptNode`
- a minimal way to reproduce the problem
- the impact you can demonstrate

Give maintainers time to fix the issue before you publish the details. A passing `npm run verify` result is a finite-model check, not a security audit.
