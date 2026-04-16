#!/usr/bin/env node
'use strict';

/**
 * hook-runner.cjs — Cross-platform hook dispatcher for claude-mem.
 *
 * Replaces the bash-only shell commands in hooks.json with portable Node.js.
 * Works identically on bash (Linux/macOS), PowerShell (Windows), and cmd.exe.
 *
 * Usage (from hooks.json via node -e bootstrap):
 *   node -e "const r=...;require(r+'/scripts/hook-runner.cjs')" <action> [args...]
 *
 * Actions:
 *   smart-install              Run smart-install.js
 *   worker-start               Start worker, wait for health, emit continue signal
 *   worker-context             Wait for healthy worker, then run context hook
 *   hook <type> <subtype>      Pass-through to bun-runner.js worker-service.cjs
 */

const { spawnSync } = require('child_process');
const { join } = require('path');
const http = require('http');

// __dirname is always the scripts/ directory regardless of how this file was required
const scripts = __dirname;
const pluginRoot = join(scripts, '..');

const bunRunner = join(scripts, 'bun-runner.js');
const workerService = join(scripts, 'worker-service.cjs');
const smartInstall = join(scripts, 'smart-install.js');

const [, , action, ...rest] = process.argv;

function run(args) {
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    cwd: pluginRoot,
  });
  return result.status || 0;
}

function waitForHealth(retriesLeft, callback) {
  const req = http.get('http://localhost:37777/health', () => callback(true));
  req.on('error', () => {
    if (retriesLeft > 0) {
      setTimeout(() => waitForHealth(retriesLeft - 1, callback), 1000);
    } else {
      callback(false);
    }
  });
  req.setTimeout(1000, () => req.destroy());
}

switch (action) {
  case 'smart-install':
    process.exit(run([smartInstall]));

  case 'worker-start':
    // Start worker, wait up to 20s for health, then emit the continue signal
    run([bunRunner, workerService, 'start']);
    waitForHealth(20, () => {
      process.stdout.write('{"continue":true,"suppressOutput":true}\n');
      process.exit(0);
    });
    break;

  case 'worker-context':
    // Only run context hook if worker is already healthy
    waitForHealth(20, (ok) => {
      if (ok) run([bunRunner, workerService, 'hook', 'claude-code', 'context']);
      process.exit(0);
    });
    break;

  default:
    // Pass-through: e.g. "hook claude-code observation", "hook claude-code summarize"
    process.exit(run([bunRunner, workerService, action, ...rest]));
}
