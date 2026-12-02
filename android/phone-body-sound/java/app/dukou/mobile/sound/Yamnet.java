package app.dukou.mobile.sound;

import java.nio.ByteBuffer;
import java.util.Arrays;
import org.tensorflow.lite.DataType;
import org.tensorflow.lite.Interpreter;

/** One worker owns the interpreter. The caller supplies the pinned local model. */
public final class Yamnet implements BodySoundCapture.Model, AutoCloseable {
    private final Interpreter interpreter;

    public static Yamnet read(java.io.InputStream input) throws java.io.IOException {
        ByteBuffer model = ByteBuffer.allocateDirect(input.available()).order(java.nio.ByteOrder.nativeOrder());
        byte[] part = new byte[16384];
        int n;
        while ((n = input.read(part)) != -1) model.put(part, 0, n);
        model.flip();
        return new Yamnet(model);
    }

    public Yamnet(ByteBuffer model) {
        interpreter = new Interpreter(model, new Interpreter.Options().setNumThreads(1));
        if (!Arrays.equals(interpreter.getInputTensor(0).shape(), new int[]{15600})
                || !Arrays.equals(interpreter.getOutputTensor(0).shape(), new int[]{1, 521})
                || interpreter.getInputTensor(0).dataType() != DataType.FLOAT32
                || interpreter.getOutputTensor(0).dataType() != DataType.FLOAT32) {
            interpreter.close();
            throw new IllegalArgumentException("yamnet_shape");
        }
    }

    @Override public float[] predict(float[] pcm) {
        float[][] scores = new float[1][521];
        interpreter.run(pcm, scores);
        return scores[0];
    }

    @Override public void close() { interpreter.close(); }
}
