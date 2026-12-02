class PhoneCapture extends AudioWorkletProcessor {
  constructor(){super();this.buffer=new Int16Array(3200);this.count=0;}
  process(inputs){const input=inputs[0]?.[0];if(input)for(const sample of input){this.buffer[this.count++]=Math.round(Math.max(-1,Math.min(1,sample))*(sample<0?32768:32767));if(this.count===3200){this.port.postMessage(this.buffer.buffer,[this.buffer.buffer]);this.buffer=new Int16Array(3200);this.count=0;}}return true;}
}
registerProcessor('phone-capture',PhoneCapture);
