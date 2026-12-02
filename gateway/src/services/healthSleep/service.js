import { HealthValidationError, syncHealthRecords } from '../healthStore.js';
import { autonomousEventStore } from '../dukouStore.js';
import { readEffectiveWakeupSettings } from '../wakeupSettings.js';

export async function syncHealthConnect(records, sleepSource) {
  if (sleepSource !== undefined && (!sleepSource || typeof sleepSource.readable !== 'boolean'
    || !Number.isFinite(Date.parse(sleepSource.observed_at)))) {
    throw new HealthValidationError('sleep_source requires readable and observed_at.');
  }
  if (!Array.isArray(records) || (!records.length && !sleepSource)) {
    throw new HealthValidationError('records must be a non-empty array.');
  }
  const result = records.length ? await syncHealthRecords(records, { includeSleep: true })
    : { received: 0, inserted: 0, skipped: 0, inserted_record_ids: [], sleepRecords: [] };
  const { sleepRecords, ...counts } = result;
  if (sleepSource) {
    // Retried uploads observe the canonical rows again, including unchanged ones.
    // A crash between the two databases cannot lose or duplicate the opportunity.
    await autonomousEventStore('observe-sleep', {
      readable: sleepSource.readable, observed_at: new Date(sleepSource.observed_at).toISOString(),
      sessions: sleepRecords.map(({record_id,start_time,end_time,value_num})=>({record_id,start_time,end_time,value_num})),
      now: new Date().toISOString(),
      enabled: (await readEffectiveWakeupSettings()).enabled
    });
  }
  return counts;
}
