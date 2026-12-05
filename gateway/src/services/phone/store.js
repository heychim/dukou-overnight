// The host owns the durable outbox, authentication and its normal retry/cleanup jobs.
// callWorker must commit both local history and the outbox before resolving.
export function createPhoneStore({callWorker, canonicalSyncEnabled, drainPendingKiwiCanonicalSyncs, drainPendingKiwiInvalidations}) {
  let phoneSyncPending=false,phoneSyncRunning=null;
  function syncPhoneReceipts() {
    phoneSyncPending=true;
    if(phoneSyncRunning)return;
    phoneSyncRunning=(async()=>{
      while(phoneSyncPending){phoneSyncPending=false;await drainPendingKiwiCanonicalSyncs();}
    })().catch(()=>{/* Durable outbox remains available to the next normal drain. */})
      .finally(()=>{phoneSyncRunning=null;});
  }

  async function phoneStore(payload) {
    let result;
    try { result = await callWorker('phone', {...payload,canonical_sync_required:canonicalSyncEnabled()}); }
    catch(error) { let code;try { code=JSON.parse(error.message).error; }catch{} throw new Error(/^phone_[a-z_]+$/.test(code)?code:'phone_failed'); }
    // Prompts read the committed local history. Replication uses the same durable
    // outbox; neither hearing a chunk nor answering a user needs to wait for it.
    if(canonicalSyncEnabled() && (['played','user'].includes(payload.op) && result.outcome==='saved'
      || payload.op==='nightResume' && result.outcome!=='replayed'))syncPhoneReceipts();
    if(payload.op==='delete') await drainPendingKiwiInvalidations();
    return result;
  }

  return phoneStore;
}
