import { access, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syncCloudHeartRecords } from '../healthStore.js';
import { runHeartWorker } from './process.js';

export const HEART_SYNC_INTERVAL = 5 * 60 * 1000;
const safeReasons = new Set(['login_required', 'official_confirmation_required', 'cloud_request_failed']);
const initial = () => ({ enabled: false, region: 'us', lastAttempt: null, lastSuccess: null, latestSampleAt: null,
  sampleCount: 0, warningCount: 0, invalidCount: 0, error: null });

export function createHeartCloudService({ directory, run = runHeartWorker, importRecords = syncCloudHeartRecords, onSync = async () => {}, onReset = async () => {} }) {
  const statePath = path.join(directory, 'status.json');
  let state, loading, task = null, generation = 0, timer;
  const load = async () => {
    if (!loading) loading = (async () => {
      try { state = { ...initial(), ...JSON.parse(await readFile(statePath, 'utf8')) }; }
      catch (error) { if (error.code !== 'ENOENT') throw new Error('cloud_state_unavailable'); state = initial(); }
    })();
    await loading;
  };
  const persist = async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(`${statePath}.tmp`, JSON.stringify(state), { mode: 0o600 });
    await rename(`${statePath}.tmp`, statePath);
  };
  const hasSession = async () => { try { await access(path.join(directory, 'session.json')); return true; } catch { return false; } };
  const status = async () => {
    await load();
    return { ...state, connected: await hasSession(), busy: task?.kind || null, intervalSeconds: HEART_SYNC_INTERVAL / 1000 };
  };
  const sync = async () => {
    await load();
    if (task) return status();
    if (!state.enabled) return status();
    const current = generation, controller = new AbortController();
    const active = { kind: 'sync', controller }; task = active;
    active.promise = (async () => {
      state.lastAttempt = new Date().toISOString();
      try {
        if (!(await hasSession())) throw new Error('login_required');
        if (generation !== current) return;
        const result = await run('sync', { directory, signal: controller.signal });
        if (generation !== current) return;
        await importRecords(result.records);
        if (generation !== current) return;
        Object.assign(state, { lastSuccess: new Date().toISOString(), latestSampleAt: result.latestSampleAt,
          sampleCount: result.sampleCount, warningCount: result.warningCount, invalidCount: result.invalidCount, error: null });
        await onSync({ latestSampleAt: state.latestSampleAt, sampleCount: state.sampleCount });
      } catch (error) {
        if (generation === current) {
          state.error = safeReasons.has(error.message) ? error.message : 'cloud_request_failed';
          if (state.error === 'login_required') state.enabled = false;
        }
      } finally {
        try { if (generation === current) await persist(); }
        finally { if (task === active) task = null; }
      }
    })();
    await active.promise;
    return status();
  };
  const connect = async (region, remember) => {
    await load();
    if (!['cn', 'us'].includes(region) || remember !== true) throw new Error('connection_confirmation_required');
    if (task) throw new Error('cloud_busy');
    const current = ++generation, controller = new AbortController();
    const active = { kind: 'login', controller }; task = active;
    let readyResolve, readyReject;
    const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    active.promise = (async () => {
      let connected = false;
      try {
        await run('login', { directory, region, signal: controller.signal, onMessage: message => {
          if (message.stage !== 'login' || generation !== current) return;
          const url = new URL(message.url);
          if (url.protocol !== 'https:' || !(url.hostname === 'account.xiaomi.com' || url.hostname.endsWith('.account.xiaomi.com'))) throw new Error('cloud_request_failed');
          readyResolve({ loginUrl: url.href });
        } });
        if (generation === current) {
          await onReset();
          if (generation === current) { Object.assign(state, { enabled: true, region, error: null }); await persist(); connected = true; }
        }
      } catch (error) {
        if (generation === current) { state.error = safeReasons.has(error.message) ? error.message : 'cloud_request_failed'; await persist(); }
        readyReject(new Error('cloud_request_failed'));
      } finally {
        if (task === active) task = null;
      }
      if (connected && generation === current && state.enabled) await sync();
    })();
    // Own every rejection even after the login URL has already been returned.
    active.promise.catch(() => readyReject(new Error('cloud_request_failed')));
    return ready;
  };
  const disconnect = async () => {
    await load();
    if (task?.kind === 'disconnect') { await task.promise; return status(); }
    ++generation;
    state.enabled = false;
    const previous = task, active = { kind: 'disconnect' }; task = active;
    active.promise = (async () => {
      previous?.controller?.abort();
      try {
        await previous?.promise.catch(() => {});
        await rm(path.join(directory, 'session.json'), { force: true });
        // SIGTERM can interrupt the SDK's atomic session write before rename.
        // Remove only that writer's private temporary files after child exit.
        const files = await readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
        for (const name of files.filter(name => name.startsWith('session.json.') && name.endsWith('.tmp'))) {
          await rm(path.join(directory, name), { force: true });
        }
        await onReset();
        state.error = null;
        await persist();
      } finally { if (task === active) task = null; }
    })();
    await active.promise;
    return status();
  };
  const start = () => {
    if (timer) return;
    void sync().catch(() => {});
    timer = setInterval(() => { void sync().catch(() => {}); }, HEART_SYNC_INTERVAL);
    timer.unref?.();
  };
  const close = async () => { clearInterval(timer); timer = null; task?.controller?.abort(); await task?.promise.catch(() => {}); };
  return { status, sync, connect, disconnect, start, close };
}

let singleton;
export function getHeartCloudService() {
  if (!singleton) singleton = createHeartCloudService({
    directory: path.join(process.env.DUKOU_DATA_DIR || path.resolve('data'), 'heart-cloud'),
    onSync: async snapshot => {
      const { observeHeartRate } = await import('../autonomousEvents/service.js');
      await observeHeartRate(snapshot);
    },
    onReset: async () => {
      const { revokeHeartRate } = await import('../autonomousEvents/service.js');
      await revokeHeartRate();
    }
  });
  return singleton;
}
