package app.dukou.mobile;

import android.media.*;
import android.media.audiofx.*;
import java.io.IOException;

/** Open exactly one audio session; callers close before changing the microphone source. */
final class PhoneRecorder implements AutoCloseable {
    AudioRecord record;
    AcousticEchoCanceler echo;
    NoiseSuppressor noise;
    int source;

    static PhoneRecorder open(AudioManager manager,boolean watch)throws IOException {
        PhoneRecorder result=new PhoneRecorder();
        try{
            manager.setMode(watch?AudioManager.MODE_NORMAL:AudioManager.MODE_IN_COMMUNICATION);
            int source=watch?("true".equalsIgnoreCase(manager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED))
                ?MediaRecorder.AudioSource.UNPROCESSED:MediaRecorder.AudioSource.VOICE_RECOGNITION):MediaRecorder.AudioSource.VOICE_COMMUNICATION;
            int min=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
            result.allocate(source,min);
            if(watch && result.record.getState()!=AudioRecord.STATE_INITIALIZED && source==MediaRecorder.AudioSource.UNPROCESSED){
                result.close();result.allocate(MediaRecorder.AudioSource.VOICE_RECOGNITION,min);
            }
            if(result.record.getState()!=AudioRecord.STATE_INITIALIZED)throw new IOException("phone_audio_unavailable");
            if(!watch){
                if(AcousticEchoCanceler.isAvailable()){result.echo=AcousticEchoCanceler.create(result.record.getAudioSessionId());if(result.echo!=null)result.echo.setEnabled(true);}
                if(NoiseSuppressor.isAvailable()){result.noise=NoiseSuppressor.create(result.record.getAudioSessionId());if(result.noise!=null)result.noise.setEnabled(true);}
            }
            result.record.startRecording();
            return result;
        }catch(RuntimeException|IOException error){result.close();throw error;}
    }
    private void allocate(int source,int min){
        this.source=source;
        record=new AudioRecord(source,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(12800,min));
    }
    boolean clean(){return echo!=null&&echo.getEnabled()&&noise!=null&&noise.getEnabled();}
    @Override public void close(){
        if(record!=null){try{record.stop();}catch(RuntimeException ignored){}}
        if(echo!=null){echo.release();echo=null;}if(noise!=null){noise.release();noise=null;}
        if(record!=null){record.release();record=null;}
    }
}
