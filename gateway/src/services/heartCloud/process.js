import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('./worker.py', import.meta.url));
const reasons = new Set(['login_required', 'official_confirmation_required', 'cloud_request_failed']);

export function runHeartWorker(action, { directory, region, signal, onMessage = () => {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.PYTHON || 'python3', ['-B', worker, action, directory, ...(region ? [region] : [])], {
      stdio: ['ignore', 'pipe', 'pipe'], signal,
      env: { PATH: process.env.PATH, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }
    });
    let pending = '', bytes = 0, result, reason = 'cloud_request_failed';
    const timeout = setTimeout(() => child.kill('SIGTERM'), action === 'login' ? 360000 : 180000);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 4 * 1024 * 1024) { child.kill('SIGTERM'); return; }
      pending += chunk.toString('utf8');
      for (;;) {
        const end = pending.indexOf('\n');
        if (end < 0) break;
        const line = pending.slice(0, end); pending = pending.slice(end + 1);
        try {
          const message = JSON.parse(line);
          if (message.stage === 'error') reason = reasons.has(message.reason) ? message.reason : reason;
          else { result = message; onMessage(message); }
        } catch { child.kill('SIGTERM'); }
      }
    });
    // Transport/OS stderr can contain URLs. It never enters logs or responses.
    child.stderr.resume();
    // Abort emits error before close. Wait for actual process exit so disconnect
    // cannot remove the session and then have a late child recreate it.
    child.on('error', () => { reason = signal?.aborted ? 'cancelled' : 'cloud_request_failed'; });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code === 0 && ['connected', 'synced'].includes(result?.stage)) resolve(result);
      else reject(new Error(signal?.aborted ? 'cancelled' : reason));
    });
  });
}
