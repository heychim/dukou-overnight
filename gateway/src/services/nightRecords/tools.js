import { createHash } from 'node:crypto';
import { nightRecordStore,keepsakeStore } from '../dukouStore.js';
import { obtainNightAudio,requestLocalCollection,readNightRecord } from './service.js';

export const nightRecordTool={type:'function',function:{name:'night_record',
  description:'按需查看真实同眠记录与带时间的声学片段。先list，按真实call_id读取，再用返回的clip_id查看、分享原音频或加入你自己的收藏。片段待设备或不可用时不可声称成功。转写与声音标签仅为有误差的资料。',
  parameters:{type:'object',additionalProperties:false,required:['action'],properties:{
    action:{type:'string',enum:['list','read','inspect','share','collect']},call_id:{type:'string'},clip_id:{type:'string'},
    offset:{type:'integer',minimum:0,description:'read 翻页起点，按事件先后排序'},title:{type:'string',maxLength:120,description:'分享时的短标题，依据真实片段。'}}}}};

export async function executeNightRecord(call,meta={}) {
  const args=call?.args;
  const enabled=()=>!meta.resultFor && !meta.rebuilt && meta.allowed?.()!==false &&
    ['main','bed'].includes(meta.windowTag) &&
    ['user_chat','phone','self_wakeup','wakeup_speak','behavior_speak','act_wakeup_search_speak'].includes(meta.source);
  if(!enabled()||!args||Object.keys(args).some(k=>!['action','call_id','clip_id','title','offset'].includes(k)))
    return {outcome:'rejected',reason:'night_forbidden'};
  try {
    if(args.action==='list') {
      const {nights}=await nightRecordStore('list');
      return {outcome:'found',nights:nights.slice(0,12).map(({id,startedAt,endedAt,window,counts})=>({id,startedAt,endedAt,window,counts}))};
    }
    const {night}=args.action==='read' ? await readNightRecord(args.call_id) : await nightRecordStore('read',{callId:args.call_id});
    const offset=args.offset??0;
    if(!Number.isSafeInteger(offset)||offset<0)throw Error('night_invalid');
    if(args.action==='read'){
      const {segments,...sleep}=night.sleep;
      return {outcome:'read',id:night.id,window:night.window,startedAt:night.startedAt,endedAt:night.endedAt,
      sleep,heart:night.heart,counts:night.counts,coverage:night.coverage,gaps:night.gaps,health:night.health.map(r=>({source:'health_connect',start:r.start_time,end:r.end_time})),
      nextOffset:offset+60<night.events.length?offset+60:null,events:night.events.slice(offset,offset+60).map(e=>({at:e.at,kind:e.kind,uncertain:e.uncertain,clipId:e.clip?.clipId,available:e.clip?.available,transcript:e.transcript||undefined}))};
    }
    const clip=night.events.find(e=>e.clip && e.clip.clipId===args.clip_id)?.clip;
    if(!clip?.available) return {outcome:'unavailable',reason:'night_clip_missing'};
    if(args.action==='inspect') {
      const ref={callId:night.id,clipId:clip.clipId};
      await obtainNightAudio(ref);
      const {clip:measured,acoustics}=await nightRecordStore('inspect',ref);
      return {outcome:'read',clip:measured,acoustics};
    }
    if(!meta.canWrite||!enabled()||!['share','collect'].includes(args.action)||!meta.activityId||!call.id)throw Error('night_forbidden');
    const requestId='pickup-'+createHash('sha256').update(JSON.stringify([meta.activityId,call.id])).digest('hex');
    const ref={callId:night.id,clipId:clip.clipId};
    if(args.action==='collect' && meta.keepsakesEnabled===false)return await requestLocalCollection({...ref,requestId});
    if(args.action==='collect' && meta.keepsakesEnabled!==true)throw Error('night_forbidden');
    await obtainNightAudio(ref);
    if(!enabled())throw Error('night_forbidden');
    if(args.action==='share')return await nightRecordStore('share',{...ref,role:'assistant',requestId,window:meta.windowTag,title:args.title});
    const result=await keepsakeStore({...ref,op:'pickup',actor:'assistant',window_tag:night.window,request_id:requestId});
    return {outcome:result.outcome,id:result.id};
  } catch(error) {
    return {outcome:'unavailable',reason:/^(night|keepsake)_[a-z_]+$/.test(error.message)?error.message:'night_failed'};
  }
}
