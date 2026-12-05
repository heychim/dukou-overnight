import express from 'express';
import {phoneStore} from '../dukouStore.js';
export function createPhoneRouter(service){
  const router=express.Router();
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  const handle=fn=>async(req,res)=>{try{if(!service.enabled)throw Error('phone_closed');await service.ready;await fn(req,res);}catch(e){const code=/^phone_[a-z_]+$/.test(e.message)?e.message:'phone_failed';if(!res.headersSent)res.status(code==='phone_closed'?503:code==='phone_missing'?404:code.includes('conflict')||code.includes('busy')||code==='phone_attached'?409:400).json({error:{message:code}});else res.end();}};
  router.get('/history',handle(async(_req,res)=>res.json(await phoneStore({op:'list'}))));
  router.post('/',handle(async(req,res)=>res.json(await service.create(req.body||{}))));
  router.get('/:id',handle(async(req,res)=>res.json((req.query.watch==='1' && await service.pollWatch(req.params.id)) || await phoneStore({op:'get',id:req.params.id}))));
  router.delete('/:id',handle(async(req,res)=>res.json(await phoneStore({op:'delete',id:req.params.id}))));
  router.get('/:id/events',handle(async(req,res)=>{
    // Exactly one audio owner. Leaving the page does not close this App/native-owned stream.
    let detach;
    detach=service.attach(req.params.id,event=>{
      if(!res.headersSent){res.status(200).set({'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});res.flushHeaders();}
      if(res.writableLength>2500000){res.destroy();return;}
      res.write('data: '+JSON.stringify(event)+'\n\n');
    },req.query.sound==='yamnet');
    const heartbeat=setInterval(()=>res.write(': keepalive\n\n'),10000);heartbeat.unref();
    res.on('close',()=>{clearInterval(heartbeat);detach();});
  }));
  for(const action of ['overnight','watch','resume','reconnect'])router.post('/:id/'+action,handle(async(req,res)=>{
    res.json(await service[action](req.params.id,req.body || {}));
  }));
  for(const action of ['accept','end','text','played','stopped','mute'])router.post('/:id/'+action,handle(async(req,res)=>{
    const p=req.body||{},id=req.params.id;
    if(action==='end'&&!['ended','declined','interrupted'].includes(p.state))throw Error('phone_invalid');
    const result=action==='text'?await service.typed(id,p.window,p.text,p.requestId):action==='played'?await service.played(id,p):action==='stopped'?service.stopped(id,p.token):action==='end'?await service.end(id,p.state,p.endedAt):action==='mute'?await service.mute(id,p.muted):await service.accept(id);
    res.json(result);
  }));
  router.post('/:id/audio',express.raw({type:'application/octet-stream',limit:'16kb'}),handle(async(req,res)=>res.json(service.audio(req.params.id,req.body,{sequence:Number(req.query.sequence),clean:req.query.clean==='true',sounds:req.get('X-Phone-Sounds'),epoch:req.query.epoch===undefined?undefined:Number(req.query.epoch)}))));
  return router;
}
