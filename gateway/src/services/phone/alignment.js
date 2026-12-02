// ElevenLabs sends audio and utterance-clock character metadata independently:
// a JSON frame can describe characters whose PCM arrives in a later frame.
export function createPhoneChunkAligner() {
  let offset=0,lastEnd=0,held=null;
  const pending=[];
  function release(chunk,final=false) {
    const boundary=chunk.offset+chunk.duration,chars=[],ends=[];
    // The observed v4 final punctuation ends 80 ms beyond the actual PCM. Only
    // at EOF may a <=100 ms alignment overhang commit on full-tail playback.
    if(final&&pending.some(c=>c.end>boundary+100))throw Error('phone_alignment_invalid');
    while(pending.length&&(final||pending[0].end<=boundary)){
      const c=pending.shift();
      if(c.end<chunk.offset)throw Error('phone_alignment_invalid');
      chars.push(c.char);ends.push(Math.min(c.end,boundary)-chunk.offset);
    }
    return {pcm:chunk.pcm,duration:chunk.duration,text:chars.join(''),ends};
  }
  return {
    push(pcm,alignment) {
      if(pcm.length%2||pcm.length>1920000)throw Error('phone_audio_invalid');
      const chars=alignment?.characters||[],ends=alignment?.character_end_times_seconds||[];
      if(chars.length!==ends.length)throw Error('phone_alignment_invalid');
      chars.forEach((char,i)=>{
        const end=Math.round(ends[i]*1000);
        if(typeof char!=='string'||[...char].length!==1||typeof ends[i]!=='number'||!Number.isFinite(end)||end<lastEnd)throw Error('phone_alignment_invalid');
        lastEnd=end;pending.push({char,end});
      });
      if(!pcm.length)return null;
      const next={pcm,offset,duration:pcm.length/32};offset+=next.duration;
      const result=held?release(held):null;held=next;return result;
    },
    finish(){if(!held){if(pending.length)throw Error('phone_alignment_invalid');return null;}const result=release(held,true);held=null;return result;},
  };
}
