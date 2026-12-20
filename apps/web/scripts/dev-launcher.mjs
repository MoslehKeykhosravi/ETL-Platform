import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const [, , rawMode = 'dev', ...rawArgs] = process.argv;
const mode = rawMode === 'start' ? 'start' : 'dev';

/**
 * Translates AI Studio style CLI arguments (notably `--host <addr>` / `--host=<addr>`)
 * into the flags supported by the Next.js CLI (`-H <addr>`).
 */
function translateNextArgs(args) {
  const out = [];
  let hasPort = false;
  let hasHost = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];

    if (arg === '--host') {
      const value = args[i + 1];
      if (value && !value.startsWith('-')) {
        out.push('-H', value);
        i += 1;
        hasHost = true;
      }
      continue;
    }

    if (arg.startsWith('--host=')) {
      const value = arg.slice('--host='.length);
      if (value) {
        out.push('-H', value);
        hasHost = true;
      }
      continue;
    }

    if (arg === '-H' || arg === '--hostname') {
      hasHost = true;
      out.push(arg);
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        out.push(args[i + 1]);
        i += 1;
      }
      continue;
    }

    if (arg.startsWith('--hostname=')) {
      hasHost = true;
      out.push(arg);
      continue;
    }

    if (arg === '-p' || arg === '--port') {
      hasPort = true;
      out.push(arg);
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        out.push(args[i + 1]);
        i += 1;
      }
      continue;
    }

    if (arg.startsWith('--port=')) {
      hasPort = true;
      out.push(arg);
      continue;
    }

    out.push(arg);
  }

  if (!hasPort) {
    out.push('-p', process.env.PORT || '3000');
  }

  if (!hasHost) {
    out.push('-H', '0.0.0.0');
  }

  return out;
}

const nextBin = require.resolve('next/dist/bin/next', { paths: [appRoot] });
const nextArgs = [mode, ...translateNextArgs(rawArgs)];
const nodeEnv = mode === 'start' ? 'production' : 'development';

const child = spawn(process.execPath, [nextBin, ...nextArgs], {
  cwd: appRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: nodeEnv,
  },
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
