import express from 'express';
import {nightInviteStore} from '../dukouStore.js';

// Background activities have no HTTP request. Bind to the running Gateway's actual services.
let readRuntime = () => ({enabled:false,keepsakesEnabled:false});
export const configureNightRuntime = reader => { readRuntime=reader; };
export const nightRuntime = () => readRuntime();

export const invitationTool = { type:'function', function:{
  name:'invite_to_sleep', description:'在当前聊天留一张同眠邀请。对方接受后才能开始，不再催促。',
  parameters:{type:'object',additionalProperties:false,required:['text'],properties:{
    text:{type:'string',description:'结合真实上下文写一条简短邀请',maxLength:240}
  }}
}};

export function proposeNightInvitation(args,{enabled,canWrite,windowTag,activityId,source}) {
  if (!enabled || !canWrite || !activityId || !['main','bed'].includes(windowTag)
      || !['user_chat','self_wakeup','wakeup_speak','behavior_speak'].includes(source))
    return {outcome:'rejected',reason:'night_invite_unavailable'};
  if (typeof args?.text !== 'string' || !args.text.trim() || args.text.length > 240
      || Object.keys(args).some(key => key !== 'text')) return {outcome:'rejected',reason:'invalid_invitation'};
  return nightInviteStore({op:'propose',window:windowTag,activity:activityId,text:args.text.trim()});
}

export async function authorizedNightInvitation(id,window,callId) {
  if (typeof id !== 'string' || id.length > 100) return false;
  return (await nightInviteStore({op:'authorize',id,window,callId})).authorized === true;
}

export function nightInviteRouter() {
  const router = express.Router();
  router.post('/:id',async (req,res) => {
    if (!req.app.locals.phone?.enabled) return res.sendStatus(503);
    const {window,decision} = req.body || {};
    if (!['main','bed'].includes(window) || !['accepted','declined'].includes(decision))
      return res.sendStatus(400);
    try {
      const result = await nightInviteStore({op:'answer',window,id:req.params.id,decision});
      res.set('Cache-Control','no-store').status(result.outcome === decision ? 200 : 409).json(result);
    } catch { res.sendStatus(503); }
  });
  return router;
}
