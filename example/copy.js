const copy = {
  title: ['渡口 · 同眠', 'Dukou · Overnight'],
  sample: ['同眠示例', 'Overnight demo'],
  description: [
    '虚构的一晚，包含合成心率和一段提示音。通话演示使用模拟字幕与声波。',
    'Explore a sample night with simulated heart-rate data and a short audio clip. The call uses scripted captions and a simulated waveform.',
  ],
  chat: ['示例聊天', 'Demo chat'],
  returnToCall: ['返回同眠', 'Return to call'],
  simulateWake: ['模拟唤回', 'Simulate speaking again'],
  simulateWatch: ['模拟守夜', 'Simulate quiet watch'],
  sampleAudio: ['示例音频', 'Sample audio'],
  reopenReport: ['重看昨夜总结', 'Reopen sleep report'],
  noDevice: ['体验无设备数据', 'Try without device data'],
  fullExample: ['载入完整示例', 'Load full example'],
  simulateCall: ['模拟同眠通话', 'Try an overnight call'],
  saved: ['示例收藏', 'Saved clips'],
  opening: ['窗外的雨停了。', 'The rain has stopped.'],
  answer: ['那我们再听一会儿。', 'Let’s listen a little longer.'],
  resume: ['你还在吗？', 'Are you still there?'],
  reply: ['在，刚听见你说话了。', 'I’m here. I heard you.'],
  tone: ['合成示例音', 'Sample tone'],
};

export const exampleText = (locale,key) => copy[key][locale==='en'?1:0];
