export function pcmToWav(pcm, rate = 16000) {
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2) throw new Error('voice_audio_invalid');
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(pcm.length,40);pcm.copy(wav,44);
  return wav;
}
export function inspectWav(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length<44 || bytes.length>1920044 || bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WAVE' || bytes.toString('ascii',12,16)!=='fmt ' || bytes.readUInt32LE(16)!==16 || bytes.readUInt16LE(20)!==1 || bytes.readUInt16LE(22)!==1 || bytes.readUInt32LE(24)!==16000 || bytes.readUInt32LE(28)!==32000 || bytes.readUInt16LE(32)!==2 || bytes.readUInt16LE(34)!==16 || bytes.toString('ascii',36,40)!=='data' || bytes.readUInt32LE(40)!==bytes.length-44 || bytes.readUInt32LE(4)!==bytes.length-8 || (bytes.length-44)%2) throw new Error('voice_audio_invalid');
  const durationMs=(bytes.length-44)/32;
  if(durationMs<300 || durationMs>60000)throw new Error('voice_audio_invalid');
  const waveform=[];
  for(let bin=0;bin<32;bin++) {
    const start=Math.floor((bytes.length-44)/2*bin/32),end=Math.floor((bytes.length-44)/2*(bin+1)/32);
    let energy=0;for(let i=start;i<end;i++)energy+=(bytes.readInt16LE(44+i*2)/32768)**2;
    waveform.push(Math.sqrt(energy/Math.max(1,end-start)));
  }
  return {durationMs:Math.round(durationMs),waveform};
}
