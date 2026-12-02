// Read the description saved with this utterance. Never reclassify old audio.
export const SOUND_OBSERVATION_INSTRUCTION = '〔声音：…〕是当时的声学推测，不是用户原话或长期记忆事实。';

export function withSoundObservation(message) {
  if (message?.role !== 'user' || typeof message.sound_observation !== 'string') return message;
  const description = message.sound_observation.replace(/[\r\n\t〔〕]/g, ' ').trim().replace(/[。；;]+$/, '').slice(0, 240);
  if (!description || !message.content) return message;
  const label = `〔声音：${description}〕`;
  return { ...message, content: Array.isArray(message.content)
    ? [...message.content, { type: 'text', text: label }]
    : `${message.content}\n${label}` };
}
