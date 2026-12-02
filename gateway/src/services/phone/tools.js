import {AsyncLocalStorage} from 'node:async_hooks';
const context=new AsyncLocalStorage();
export const withPhoneTools=(owner,work)=>context.run(owner,work);
export const phoneDeviceScope=()=>context.getStore()?.device;
export const phoneExecutionAllowed=()=>context.getStore()?.allowed?.()!==false;
export const phoneTool={name:'phone',effect:'在当前会话中拨打、接听、拒绝或挂断电话',execution:'直调',resident:true,rendered:true,schema:{type:'function',function:{name:'phone',description:'You may autonomously dial the user in the current conversation, accept/decline an incoming call, or hang up. A successful result is required. Never invent a new contact intent to evade the server retry limit. No background dialing without existing wakeup permission.',parameters:{type:'object',properties:{action:{type:'string',enum:['dial','accept','decline','hangup']},window:{type:'string',enum:['main','bed']}},required:['action'],additionalProperties:false}}}};
export async function executePhoneTool(call,meta) {
  const owner=context.getStore(),args=call.args;
  if(!owner||!phoneExecutionAllowed()||!meta.canWrite||meta.resultFor||!args||Object.keys(args).some(k=>!['action','window'].includes(k))||!['dial','accept','decline','hangup'].includes(args.action)||args.window&&!['main','bed'].includes(args.window))return {outcome:'rejected',reason:'phone_forbidden'};
  return owner.execute(args,{...meta,callId:call.id});
}
