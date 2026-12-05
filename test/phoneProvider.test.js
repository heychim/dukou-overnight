import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createPhoneProvider} from '../gateway/src/services/phone/provider.js';

const config={allowPaidCalls:true,apiKey:'synthetic-key',voiceId:'synthetic',modelId:'synthetic',
  fetchImpl:async()=>{throw Error('unnecessary_token_request');}};

test('the real Node WebSocket sends the server credential in its handshake, without a token request or URL secret',async()=>{
  let socket,handshake;
  const server=createServer();
  server.on('upgrade',(request,peer)=>{
    socket=peer;handshake={url:request.url,key:request.headers['xi-api-key']};
    const accept=createHash('sha1').update(request.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    peer.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const seen=[];
  const provider=createPhoneProvider({...config,WebSocketImpl:class{
    constructor(url,options){
      assert.equal(url.origin,'wss://api.elevenlabs.io');
      assert.equal(url.searchParams.has('token'),false);assert.ok(!url.href.includes(config.apiKey));
      return new WebSocket(`ws://127.0.0.1:${server.address().port}${url.pathname}${url.search}`,options);
    }
  }});
  let stream;
  try{
    stream=await provider.listen(e=>seen.push(e),new AbortController().signal,true);
    assert.equal(handshake.key,config.apiKey);assert.ok(!handshake.url.includes(config.apiKey));
    const data=Buffer.from(JSON.stringify({message_type:'committed_transcript',text:'合成唤回'}));
    socket.write(Buffer.concat([Buffer.from([0x81,data.length]),data]));
    for(let i=0;i<100&&!seen.length;i++)await delay(10);
    assert.deepEqual(seen,[{type:'committed_transcript',text:'合成唤回'}]);
  }finally{stream?.close();socket?.destroy();await new Promise(resolve=>server.close(resolve));}
});

test('cancelling during a handshake rejects immediately even if the transport emits no close event',async()=>{
  const controller=new AbortController();let closes=0,socket;
  const provider=createPhoneProvider({...config,WebSocketImpl:class extends EventTarget{
    constructor(){super();socket=this;}
    close(){closes++;}
  }});
  const opening=provider.listen(()=>assert.fail('cancelled stream emitted a transcript'),controller.signal);
  controller.abort();
  await assert.rejects(()=>Promise.race([opening,delay(150).then(()=>{throw Error('handshake_still_waiting');})]),/phone_cancelled/);
  socket.dispatchEvent(new Event('open'));assert.equal(closes,1);
});

test('a closed provider and an already cancelled opening perform no network work',async()=>{
  let sockets=0;const WebSocketImpl=class{constructor(){sockets++;}};
  await assert.rejects(()=>createPhoneProvider({...config,allowPaidCalls:false,WebSocketImpl}).listen(()=>{}),/phone_provider_closed/);
  const signal=AbortSignal.abort();
  await assert.rejects(()=>createPhoneProvider({...config,WebSocketImpl}).listen(()=>{},signal),/phone_cancelled/);
  assert.equal(sockets,0);
});
