// A bounded queue on one AudioContext clock. Receipts follow the output clock,
// independently of scheduling the next buffer; prefetched sound is never "heard".
export function createPhonePlayback(context, onReceipt, onError) {
  let queue=[], paused=false, closed=false, receipts=Promise.resolve(), timer;
  const position=p=>Math.max(0,Math.min(p.duration,p.offset+(p.source?(context.getOutputTimestamp().contextTime-p.started)*1000:0)));
  function report(p) {
    const ms=position(p);
    if(ms>0)receipts=receipts.then(()=>onReceipt({segment:p.segment,ms})).catch(onError);
  }
  function poll() {
    clearTimeout(timer);
    if(closed||paused)return;
    while(queue.length&&position(queue[0])>=queue[0].duration){
      const p=queue.shift();p.offset=p.duration;p.source?.disconnect();p.source=null;report(p);
    }
    if(queue.length)timer=setTimeout(poll,20);
  }
  function schedule() {
    if(paused||closed)return;
    let start=context.currentTime;
    for(const p of queue){
      if(!p.source){
        const source=context.createBufferSource();source.buffer=p.buffer;source.connect(context.destination);
        p.started=start;p.source=source;source.start(start,p.offset/1000);
      }
      start=Math.max(start,p.started+(p.duration-p.offset)/1000);
    }
    poll();
  }
  function pause(reportHeard=true) {
    paused=true;clearTimeout(timer);
    for(const p of queue){
      p.offset=position(p);p.source?.stop();p.source?.disconnect();p.source=null;if(reportHeard)report(p);
    }
    if(reportHeard)queue=queue.filter(p=>p.offset<p.duration);
    return receipts;
  }
  return {
    add(e) {
      if(closed)return;
      if(queue.length>=3)throw Error('phone_audio_order');
      const bytes=Uint8Array.from(atob(e.pcm),c=>c.charCodeAt(0));
      if(!bytes.length||bytes.length%2||bytes.length>1920000||e.duration!==bytes.length/32)throw Error('phone_audio_invalid');
      const view=new DataView(bytes.buffer),buffer=context.createBuffer(1,bytes.length/2,16000),channel=buffer.getChannelData(0);
      for(let i=0;i<channel.length;i++)channel[i]=view.getInt16(i*2,true)/32768;
      queue.push({...e,buffer,offset:0,source:null});schedule();
    },
    pause,
    resume(){paused=false;schedule();},
    async stop(){pause();queue=[];await receipts;},
    close(){closed=true;paused=true;clearTimeout(timer);for(const p of queue){p.source?.stop();p.source?.disconnect();}queue=[];},
  };
}
