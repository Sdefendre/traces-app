import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BYO_AGENT_IDS,
  BYO_AGENTS,
  assertByoReady,
  buildByoPrompt,
  buildChatArgs,
  extractAssistantText,
  failClosedMessage,
  interpretStatusProbe,
  redactSecrets,
  type ByoAgentId,
  type ByoAgentStatus,
  type CommandResult,
} from '../../shared/byo-agents';
import { getVaultRoot } from './file-system';

const STATUS_TIMEOUT_MS = 15_000;
const CHAT_TIMEOUT_MS = 180_000;

const ENV_SECRETS_TO_STRIP = [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'XAI_API_KEY',
  'GOOGLE_API_KEY',
  'CODEX_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
];

export interface ByoChatRequest {
  messages: { role: string; content: string }[];
  provider: ByoAgentId;
  systemPrompt?: string;
}

export interface ByoChatResult {
  message: string;
  toolCalls: { name: string; args: Record<string, string>; result: string }[];
}

export async function getByoAgentStatuses(): Promise<ByoAgentStatus[]> {
  const statuses: ByoAgentStatus[] = [];
  for (const id of BYO_AGENT_IDS) {
    statuses.push(await getByoAgentStatus(id));
  }
  return statuses;
}

export async function getByoAgentStatus(id: ByoAgentId): Promise<ByoAgentStatus> {
  const def = BYO_AGENTS[id];
  const resolvedPath = await resolveBinary(def.binary);
  if (!resolvedPath) {
    const probe = interpretStatusProbe({ id, installed: false, result: null });
    return {
      id,
      label: def.label,
      binary: def.binary,
      installed: false,
      signedIn: false,
      resolvedPath: null,
      detail: probe.detail,
    };
  }

  const result = await runCommand({
    command: resolvedPath,
    args: def.statusArgs,
    timeoutMs: STATUS_TIMEOUT_MS,
    env: sanitizedEnv(),
  }).catch((error): CommandResult => ({
    exitCode: 1,
    stdout: '',
    stderr: error instanceof Error ? error.message : String(error),
  }));

  const probe = interpretStatusProbe({ id, installed: true, result });
  return {
    id,
    label: def.label,
    binary: def.binary,
    installed: true,
    signedIn: probe.signedIn,
    resolvedPath,
    detail: probe.detail,
  };
}

export async function startByoAgentLogin(id: ByoAgentId): Promise<{ started: boolean; detail: string }> {
  const def = BYO_AGENTS[id];
  const resolvedPath = await resolveBinary(def.binary);
  if (!resolvedPath) {
    return {
      started: false,
      detail: failClosedMessage({
        id,
        label: def.label,
        binary: def.binary,
        installed: false,
        signedIn: false,
        resolvedPath: null,
        detail: `${def.label} CLI was not found on PATH.`,
      }),
    };
  }

  try {
    const detail = await launchLogin(resolvedPath, def.loginArgs);
    return { started: true, detail };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      started: false,
      detail:
        `Could not start ${def.loginCommand}. Run it in a terminal, then Recheck. ` +
        redactSecrets(message),
    };
  }
}

export async function handleByoChat(opts: ByoChatRequest): Promise<ByoChatResult> {
  const status = await getByoAgentStatus(opts.provider);
  assertByoReady(status);

  const vaultRoot = getVaultRoot();
  if (!vaultRoot) {
    throw new Error('No vault is open. Open a vault before chatting with a bring-your-own agent.');
  }

  const prompt = buildByoPrompt({
    systemPrompt: opts.systemPrompt ?? '',
    messages: opts.messages,
  });
  const args = buildChatArgs({ id: opts.provider, prompt, vaultRoot });
  const binary = status.resolvedPath;
  if (!binary) {
    throw new Error(failClosedMessage(status));
  }

  const result = await runCommand({
    command: binary,
    args,
    cwd: vaultRoot,
    timeoutMs: CHAT_TIMEOUT_MS,
    env: sanitizedEnv(),
  });

  const combined = redactSecrets(`${result.stdout}\n${result.stderr}`.trim());
  if (result.exitCode !== 0) {
    throw new Error(
      `${status.label} refused the request (exit ${result.exitCode}). ` +
        `If you are logged out, sign in again. Traces will not fall back to another provider. ` +
        (combined ? redactSecrets(combined) : ''),
    );
  }

  const message = extractAssistantText(result.stdout).trim();
  if (!message) {
    throw new Error(
      `${status.label} returned no text. If the CLI is logged out or blocked, sign in again. ` +
        'Traces will not fall back to another provider.',
    );
  }

  return { message, toolCalls: [] };
}

function sanitizedEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ENV_SECRETS_TO_STRIP) delete env[key];
  return env;
}

async function resolveBinary(name: string): Promise<string | null> {
  const fromShell = await resolveFromLoginShell(name);
  if (fromShell && isExecutable(fromShell)) return fromShell;

  const candidates =
    process.platform === 'win32'
      ? [name, `${name}.cmd`, `${name}.exe`, `${name}.bat`]
      : [name];

  for (const dir of extraBinDirs()) {
    for (const candidateName of candidates) {
      const candidate = path.join(dir, candidateName);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function resolveFromLoginShell(name: string): Promise<string | null> {
  const isWindows = process.platform === 'win32';
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  const command = isWindows ? 'where.exe' : shell;
  const args = isWindows ? [name] : ['-lc', `command -v ${shellQuote(name)}`];
  try {
    const result = await runCommand({ command, args, timeoutMs: 8_000, env: process.env });
    if (result.exitCode !== 0) return null;
    const first = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    return first ?? null;
  } catch {
    return null;
  }
}

function extraBinDirs(): string[] {
  const home = os.homedir();
  const dirs =
    process.platform === 'win32'
      ? [
          path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'),
          path.join(home, '.local', 'bin'),
          path.join(home, '.volta', 'bin'),
          path.join(home, '.cargo', 'bin'),
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          path.join(home, '.local', 'bin'),
          path.join(home, '.npm-global', 'bin'),
          path.join(home, 'n', 'bin'),
          path.join(home, '.volta', 'bin'),
          path.join(home, '.asdf', 'shims'),
          path.join(home, '.cargo', 'bin'),
        ];
  const pathValue = process.env.PATH ?? '';
  for (const dir of pathValue.split(path.delimiter)) {
    if (dir) dirs.push(dir);
  }
  return dirs;
}

function isExecutable(filePath: string): boolean {
  try {
    const mode = process.platform === 'win32' ? fs.constants.R_OK : fs.constants.X_OK;
    fs.accessSync(filePath, mode);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** Run a helper that opens a terminal, and fail when it reports that it could not. */
async function runLauncher(input: Parameters<typeof runCommand>[0]): Promise<void> {
  const result = await runCommand(input);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `${input.command} exited with ${result.exitCode}`);
  }
}

async function launchLogin(binary: string, args: string[]): Promise<string> {
  const command = [shellQuote(binary), ...args.map(shellQuote)].join(' ');
  if (process.platform === 'darwin') {
    await runLauncher({
      command: 'osascript',
      args: ['-e', `tell application "Terminal" to do script ${appleScriptQuote(command)}`],
      timeoutMs: 10_000,
      env: sanitizedEnv(),
    });
    return 'Terminal opened. Finish sign-in there, then click Recheck.';
  }

  if (process.platform === 'win32') {
    await runLauncher({
      command: 'cmd.exe',
      args: ['/c', 'start', '', binary, ...args],
      timeoutMs: 10_000,
      env: sanitizedEnv(),
    });
    return 'A sign-in window should open. Finish sign-in, then click Recheck.';
  }

  const terminals = [
    { command: 'x-terminal-emulator', args: ['-e', 'bash', '-lc', `${command}; echo; read -p "You can close this window." dummy`] },
    { command: 'gnome-terminal', args: ['--', 'bash', '-lc', `${command}; echo; read -p "You can close this window." dummy`] },
    { command: 'xterm', args: ['-e', 'bash', '-lc', `${command}; echo; read -p "You can close this window." dummy`] },
  ];
  for (const terminal of terminals) {
    const resolved = await resolveBinary(terminal.command);
    if (!resolved) continue;
    try {
      const child = spawn(resolved, terminal.args, {
        detached: true,
        stdio: 'ignore',
        env: sanitizedEnv(),
      });
      child.on('error', () => {});
      child.unref();
      return 'A terminal opened. Finish sign-in there, then click Recheck.';
    } catch {
      continue;
    }
  }

  const child = spawn(binary, args, {
    detached: true,
    stdio: 'ignore',
    env: sanitizedEnv(),
  });
  child.on('error', (error) => console.error('Sign-in failed to start:', error));
  child.unref();
  return 'Sign-in started. Finish it in the browser or terminal, then click Recheck.';
}

export interface ResolvedCmdShim {
  command: string;
  prefixArgs: string[];
  /** True when spawning `process.execPath` inside Electron so `ELECTRON_RUN_AS_NODE=1` is set. */
  runAsNode: boolean;
}

function resolveNodeRuntime(cmdDir: string): { command: string; runAsNode: boolean } {
  // Match npm's own .cmd shim: prefer a sibling node.exe, then node.exe on PATH / standard dirs.
  const siblingNode = path.join(cmdDir, 'node.exe');
  if (isExecutable(siblingNode)) {
    return { command: siblingNode, runAsNode: false };
  }

  if (process.platform === 'win32') {
    const candidates = [
      ...extraBinDirs(),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs'),
    ];
    for (const dir of candidates) {
      const candidate = path.join(dir, 'node.exe');
      if (isExecutable(candidate)) {
        return { command: candidate, runAsNode: false };
      }
    }
  }

  // Fallback to current runtime; set ELECTRON_RUN_AS_NODE=1 so Electron executes JS scripts as Node
  // instead of launching a new Traces GUI process (plain Node ignores this env var).
  return { command: process.execPath, runAsNode: true };
}

/**
 * Unwrap Windows npm/pnpm/yarn `.cmd`/`.bat` shims so we can spawn the underlying
 * `node <script.js>` or `.exe` directly with `shell: false`. Passing user prompts
 * through `cmd.exe` (`shell: true`) would expose them to shell metacharacter
 * injection and break multi-line/spaced arguments.
 */
export function resolveWindowsCmdShim(
  cmdPath: string,
  nodeExecPath?: string,
): ResolvedCmdShim | null {
  let content: string;
  try {
    content = fs.readFileSync(cmdPath, 'utf8');
  } catch {
    return null;
  }

  const cmdDir = path.dirname(cmdPath);
  const nodeRuntime = nodeExecPath
    ? { command: nodeExecPath, runAsNode: false }
    : resolveNodeRuntime(cmdDir);
  const expandDir = (raw: string) =>
    path.resolve(cmdDir, raw.replace(/%~?dp0%?[\\/]?/gi, '').replace(/\\/g, path.sep));

  // Standard npm/pnpm Node shim: `"%_prog%" ... "%dp0%\node_modules\...\cli.js" %*`
  const nodeShimMatch =
    /"(?:%_prog%|node(?:\.exe)?)"\s+((?:--[^\s"]+\s+)*)"([^"]+\.(?:m?js|cjs))"\s+%\*/i.exec(
      content,
    );
  if (nodeShimMatch) {
    const nodeFlags = nodeShimMatch[1]
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const scriptPath = expandDir(nodeShimMatch[2]);
    if (fs.existsSync(scriptPath)) {
      return {
        command: nodeRuntime.command,
        prefixArgs: [...nodeFlags, scriptPath],
        runAsNode: nodeRuntime.runAsNode,
      };
    }
  }

  // Fallback pattern: any quoted `%dp0%` / `%~dp0` `.js`/`.mjs`/`.cjs` target before `%*`
  const jsTargetMatch = /"((?:%~?dp0%?)[^"]+\.(?:m?js|cjs))"\s+%\*/i.exec(content);
  if (jsTargetMatch) {
    const scriptPath = expandDir(jsTargetMatch[1]);
    if (fs.existsSync(scriptPath)) {
      return {
        command: nodeRuntime.command,
        prefixArgs: [scriptPath],
        runAsNode: nodeRuntime.runAsNode,
      };
    }
  }

  // Native binary shim: `"%~dp0\...\tool.exe" %*`
  const exeTargetMatch = /"((?:%~?dp0%?)[^"]+\.exe)"\s+%\*/i.exec(content);
  if (exeTargetMatch) {
    const exePath = expandDir(exeTargetMatch[1]);
    if (fs.existsSync(exePath)) {
      return { command: exePath, prefixArgs: [], runAsNode: false };
    }
  }

  return null;
}

function runCommand(input: {
  command: string;
  args: string[];
  cwd?: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
}): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let spawnCommand = input.command;
    let spawnArgs = input.args;
    let spawnEnv = input.env;

    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(input.command)) {
      const unwrapped = resolveWindowsCmdShim(input.command);
      if (!unwrapped) {
        reject(
          new Error(
            `Refusing to execute Windows batch wrapper "${path.basename(input.command)}" through cmd.exe. Install the CLI as a native executable or standard npm package.`,
          ),
        );
        return;
      }
      spawnCommand = unwrapped.command;
      spawnArgs = [...unwrapped.prefixArgs, ...input.args];
      if (unwrapped.runAsNode) {
        spawnEnv = { ...input.env, ELECTRON_RUN_AS_NODE: '1' };
      }
    }

    const child = spawn(spawnCommand, spawnArgs, {
      cwd: input.cwd,
      env: spawnEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error(`Timed out after ${Math.round(input.timeoutMs / 1000)}s`));
    }, input.timeoutMs);

    // setEncoding keeps characters intact when their bytes are split across chunks.
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode,
        stdout: redactSecrets(stdout),
        stderr: redactSecrets(stderr),
      });
    });
  });
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function appleScriptQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
