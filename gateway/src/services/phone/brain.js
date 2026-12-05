import {overnightGuidance} from './overnight.js';
import {randomUUID} from 'node:crypto';
import {buildStoredPromptMessages} from '../../routes/chat.js';
import {forwardChatCompletion} from '../kiwiClient.js';
import {conversationReasoningFields} from '../reasoningPolicy.js';
import {acknowledgeThoughtActivity} from '../thoughts/completion.js';
import {withPhoneTools} from './tools.js';
import {SPEECH_EXPRESSION_INSTRUCTION} from '../voiceMessages/expression.js';
import {SOUND_OBSERVATION_INSTRUCTION} from '../voiceMessages/context.js';
const PHONE_INSTRUCTION='当前正在电话中，沿用当前窗口的人格和工具。回复将流式朗读，使用简短自然口语；不要输出语音/引用/分段/聊天状态标记。需要挂断或决定接听用phone工具。安静等待时仅输出<wait>。内部通话状态不是用户发言，不得保存为用户记忆。\n'+SPEECH_EXPRESSION_INSTRUCTION+SOUND_OBSERVATION_INSTRUCTION;
// One existing person/tool chain. The LLM route remains non-stream; TTS streams its actual audio.
export async function phoneReply({call,settings,userMessage,internal,cues,signal,owner,nightContext,comfort=false,morning=false}) {
  const id=randomUUID(),windowTag=call.window_tag;
  const device=!morning && owner?.device && {...owner.device, signal, live:()=>!signal?.aborted && owner.device.live()};
  const {messages,promptRouter}=await buildStoredPromptMessages({windowTag,payload:settings,currentUserMessage:userMessage,toolDirectoryEnabled:true,phoneEnabled:true,localDeviceEnabled:Boolean(device),reminderContextEnabled:true});
  if(signal?.aborted)throw Error('phone_cancelled');
  // Internal turns need their own request-only tail, never an old stored utterance.
  if(!userMessage)messages.push({role:'user',content:'[通话内部事件，非用户发言]'});
  messages.splice(messages.length-1,0,{role:'system',content:PHONE_INSTRUCTION});
  const observation=[internal?'内部状态：'+internal:'',
    cues?.length?'当前声音线索：'+cues.join('；'):'',
    overnightGuidance(call,nightContext)].filter(Boolean).join('\n');
  if(observation)messages.splice(messages.length-1,0,{role:'system',content:'[prompt-layer:dynamic:perception_context]\n'+observation});
  const guardedOwner={...owner,device,allowed:()=>!signal?.aborted};
  const result=await withPhoneTools(guardedOwner,()=>forwardChatCompletion({model:settings.model,temperature:settings.temperature,...conversationReasoningFields(settings.max_tokens),stream:false,window_tag:windowTag,conversation_id:windowTag,disable_conversation_save:true,disable_memory_retrieval:!userMessage || promptRouter.kiwiMemoryRead===false,usage_source:'phone',usage_class:comfort||morning?'automatic':'user_active',prompt_observation_mode:'metadata_only',messages,prompt_router:promptRouter,
    thought_activity_meta:{id,canWrite:true,externalAllowed:false,source:'phone',head:userMessage?.id||0,permissions:{phoneEnabled:true,phoneCall:true,progressiveTools:false,currentUserContent:userMessage?.content||''}}},{signal}));
  if(signal?.aborted)throw Error('phone_cancelled');
  if(!result.ok)throw Error('phone_model_failed');
  // Tool activity bookkeeping is separate from user/heard speech persistence.
  await acknowledgeThoughtActivity(result.thoughtActivity?.id,windowTag,true);
  const text=String(JSON.parse(result.body).choices?.[0]?.message?.content||'').trim();
  if(text==='<wait>')return '';
  return text.replace(/<split>/gi,'\n').replace(/<\/?(?:voice|quote_user|quote_assistant|end_session|block_user|unblock_user|no_reply)>/gi,'').trim();
}
