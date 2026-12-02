import express from 'express';
import { nightRecordStore, keepsakeStore } from '../dukouStore.js';
import { onNightTransfer,uploadNightAudio,readNightRecord,obtainNightAudio } from './service.js';

export function createNightRouter() {
  const router=express.Router();
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  const handle=fn=>async(req,res)=>{
    try {await fn(req,res);} catch(error) {
      const code=String(error.message).match(/^(?:night|keepsake|voice)_[a-z_]+$/)?.[0] || 'night_failed';
      res.status(code.endsWith('missing')?404:code==='night_audio_local'||code==='night_conflict'?409:
        code.endsWith('forbidden')?403:code==='night_failed'?500:400).json({error:{message:code}});
    }
  };
  const ref=req=>({callId:req.params.callId,clipId:req.params.clipId,
    ...(req.query.messageId?{messageId:Number(req.query.messageId)}:{})});
  router.get('/',handle(async(_req,res)=>res.json(await nightRecordStore('list'))));
  router.get('/local-collections',handle(async(req,res)=>res.json(req.app.locals.keepsakesEnabled
    ? {requests:[]} : await nightRecordStore('local-pending'))));
  router.post('/local-collections/:id/ack',handle(async(req,res)=>{
    if(req.app.locals.keepsakesEnabled)throw Error('night_forbidden');
    res.json(await nightRecordStore('local-ack',{requestId:req.params.id,status:req.body?.status}));
  }));
  // Only mounted by a visible Android WebView. An idle listener holds no mic or speech stream.
  router.get('/transfers',(_req,res)=>{
    res.set({'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});res.flushHeaders();res.write(': connected\n\n');
    const close=onNightTransfer(event=>res.write('data: '+JSON.stringify(event)+'\n\n'));
    res.on('close',close);
  });
  router.get('/pending-summary',handle(async(_req,res)=>res.json(await nightRecordStore('pending-summary'))));
  router.post('/:callId/summary-shown',handle(async(req,res)=>res.json(await nightRecordStore('summary-shown',{callId:req.params.callId}))));
  router.get('/:callId',handle(async(req,res)=>res.json(await readNightRecord(req.params.callId,{includeChart:req.query.chart==='1'}))));
  router.post('/:callId/sync',handle(async(req,res)=>res.json(await nightRecordStore('sync',{
    ...ref(req),coverage:req.body?.coverage,gaps:req.body?.gaps,events:req.body?.events,counts:req.body?.counts}))));
  const base='/:callId/clips/:clipId';
  router.post(base+'/request',handle(async(req,res)=>{
    if(req.body?.waitForDevice===true) {
      await obtainNightAudio(ref(req));
      return res.json({available:true});
    }
    res.json(await nightRecordStore('request',ref(req)));
  }));
  router.post(base+'/audio',express.raw({type:'audio/wav',limit:'2mb'}),handle(async(req,res)=>res.json(await uploadNightAudio(ref(req),req.body))));
  router.get(base+'/audio',handle(async(req,res)=>{
    const {audio}=await nightRecordStore('audio',ref(req));
    res.type('audio/wav').send(Buffer.from(audio,'base64'));
  }));
  router.post(base+'/unavailable',handle(async(req,res)=>res.json(await nightRecordStore('unavailable',ref(req)))));
  router.delete(base,handle(async(req,res)=>res.json(await nightRecordStore('delete',ref(req)))));
  router.post(base+'/share',handle(async(req,res)=>{
    if(typeof req.body?.requestId!=='string'||!req.body.requestId.trim()) throw Error('night_invalid');
    res.json(await nightRecordStore('share',{
    ...ref(req),role:'user',requestId:'user:'+String(req.body?.requestId||''),title:req.body?.title}));}));
  router.post(base+'/collect',handle(async(req,res)=>{
    if(!req.app.locals.keepsakesEnabled)throw Error('night_forbidden');
    res.json(await keepsakeStore({op:'pickup',actor:'user',window_tag:req.body?.window,
      ...ref(req),request_id:req.body?.requestId}));
  }));
  return router;
}
