// Delivery cues belong to synthesis, never to the conversation transcript.
// Short English [...] spans are reserved for voice directions in assistant speech.
// Known action words only drive cleanup policies; they do not limit the vocabulary.
const breathActions = ['inhales', 'exhales', 'sighs', 'gasps', 'panting'];
const soundActions = [...breathActions, 'chuckles', 'laughs', 'kisses', 'hums'];
const modifiers = ['softly', 'slowly', 'quietly', 'gently', 'deeply', 'sharply'];
const aliases = {inhale:'inhales', exhale:'exhales', sigh:'sighs', gasp:'gasps', pant:'panting',
  chuckle:'chuckles', laugh:'laughs', laughing:'laughs', kiss:'kisses', kissing:'kisses',
  whisper:'whispers', whispering:'whispers', grunt:'grunts', grunting:'grunts', hum:'hums', humming:'hums'};
// Share the same bounded syntax for synthesis, saved text and streaming alignment.
// Literal Chinese brackets, timestamps and code-like spans are not voice cues.
const cueBody = "[a-z][a-z ,'-]{0,79}";
const cuePattern = new RegExp(`\\[${cueBody}\\]`, 'gi');
const leadingCue = new RegExp(`^\\[${cueBody}\\]`, 'i');
const pendingCue = new RegExp(`^\\[${cueBody}$`, 'i');
function cueWords(cue) { return (cue.toLowerCase().match(/[a-z]+/g) || []).map(word => aliases[word] || word); }
function canonicalCue(cue) { return cue.toLowerCase().replace(/^\[([^\s\]]+)/, (_, action) => '[' + (aliases[action] || action)); }
export const SPEECH_EXPRESSION_INSTRUCTION = '沿当前人格与语境自然说话，不固定腔调。声音要求用英文方括号写简短描述，可自由组合语气和轻重，不限词表，如[warm, laughing softly]；呼吸、轻哼[hums softly]、亲吻[kisses softly]也可用。括号内最多80字符，只写声音，不放台词或剧情。中文“嗯…”“唔…”“哼…”等要念的语气词放括号外，可独立短回应；标签须搭配台词。整段同次合成，不逐句重起。标签数量不设固定上限，按语境安排，不必每轮添加，不要固定放在句首；同一停顿不叠气口，不使用[grunts]。[whispers]耳语后用[normal tone]恢复。';

export function speechTranscript(text) {
  return text.replace(cuePattern, '').trim();
}

export function standaloneSound(text) {
  // Delivery-only and retired tags cannot fabricate a sound message. The marker
  // describes its medium, not an asserted kiss/emotion inferred from generated PCM.
  const prepared = prepareSpeech(text, 'eleven_v4');
  return !/[\p{L}\p{N}\p{S}]/u.test(speechTranscript(text))
    && [...prepared.matchAll(cuePattern)].some(match => cueWords(match[0]).some(word => soundActions.includes(word)));
}

export function prepareSpeech(text, modelId) {
  // A model can still emit the retired cue; remove it without inventing a filler.
  text = text.replace(cuePattern, cue => cueWords(cue).includes('grunts') ? '' : canonicalCue(cue));
  const tagged = ['eleven_v3', 'eleven_v4'].includes(modelId);
  if (!tagged && !/[\p{L}\p{N}\p{S}]/u.test(speechTranscript(text))
    && [...text.matchAll(cuePattern)].length) return '';
  // A written interjection already supplies the vocal gesture. Keep its words
  // intact instead of adding a second breath on either side of the same pause.
  text = text.replace(cuePattern, (cue, at) => {
    const words = cueWords(cue);
    // Do not erase a combined voice direction just because it mentions a breath.
    if (!breathActions.includes(words[0]) || words.slice(1).some(word => !modifiers.includes(word))) return cue;
    const before = text.slice(0, at).replace(cuePattern, '');
    const after = text.slice(at + cue.length).replace(cuePattern, '');
    return /(?:^|[\s.…，,。！？!?])(?:嗯+|唔+|哼+|哈+|啊+|Mm+)[\s.…，,。！？!?]*$/iu.test(before)
      || /^[\s.…，,。！？!?]*(?:嗯+|唔+|哼+|哈+|啊+|Mm+)(?=[\s.…，,。！？!?]|$)/iu.test(after) ? '' : cue;
  });
  let lastEnd = -1, lastCue = '', lastBreath = false, whispering = false;
  // No tag-count budget. Only deduplicate the same cue or repeated breaths at one pause.
  return text.replace(cuePattern, (cue, at) => {
    cue = cue.toLowerCase();
    if (!tagged) return '';
    if (cue === '[normal tone]') {
      if (!whispering) return '';
      whispering = false;
      lastEnd = at + cue.length;
      lastCue = cue; lastBreath = false;
      return cue;
    }
    const adjacent = lastEnd >= 0 && /^[\s.…，,。！？!?]*$/u.test(text.slice(lastEnd, at));
    const words = cueWords(cue);
    const breath = breathActions.includes(words[0]) && words.slice(1).every(word => modifiers.includes(word));
    const duplicate = adjacent && (cue === lastCue || (breath && lastBreath));
    lastEnd = at + cue.length;
    lastCue = cue; lastBreath = breath;
    if (duplicate) return '';
    if (words.includes('whispers')) whispering = true;
    return cue;
  }).trim();
}

// Tags may span provider chunks. Hold audio only while a possible tag is incomplete,
// preserving every PCM sample and the original character clock (including emoji).
export function createSpeechAlignmentFilter() {
  let pcm = [], duration = 0, chars = [], ends = [], pending = [];
  function drain(final = false) {
    while (pending.length) {
      const text = pending.map(x => x.char).join('');
      const match = leadingCue.exec(text);
      if (match) { pending.splice(0, match[0].length); continue; }
      if (!final && (text === '[' || pendingCue.test(text))) break;
      const item = pending.shift(); chars.push(item.char); ends.push(item.end);
    }
  }
  function take() {
    if (!pcm.length) return null;
    const result = {pcm:Buffer.concat(pcm), text:chars.join(''), ends, duration};
    pcm = []; duration = 0; chars = []; ends = [];
    return result;
  }
  return {
    push(chunk) {
      pcm.push(chunk.pcm);
      [...chunk.text].forEach((char, i) => { pending.push({char, end:duration + chunk.ends[i]}); drain(); });
      duration += chunk.duration;
      if (duration > 60000) throw Error('phone_audio_limit');
      return pending.length ? null : take();
    },
    finish() { drain(true); return take(); },
  };
}
