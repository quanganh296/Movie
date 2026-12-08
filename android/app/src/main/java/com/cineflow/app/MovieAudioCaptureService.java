package com.cineflow.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Process;
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import java.io.ByteArrayOutputStream;
import java.util.ArrayDeque;

/**
 * CineFlow Zero-AudioFocus Movie Audio Capture Service (Android 10-15 / HyperOS compatible)
 * - NEVER requests AudioFocus -> NEVER pauses WebView movie playback!
 * - Primary mode ("playback"): Uses Android 10+ MediaProjection + AudioPlaybackCaptureConfiguration
 *   to capture pure internal movie audio directly (works with headphones, zero ambient room noise!).
 * - Fallback mode ("mic"): Uses native AudioRecord(VOICE_RECOGNITION / MIC) which ALSO never steals
 *   AudioFocus and never pauses movie playback!
 * - Runs lightweight native Java high-pass vocal filter + adaptive VAD so JS only receives clean
 *   spoken phrases (0.65s - 3.4s) encoded as compact 16kHz mono PCM16 Base64.
 */
public class MovieAudioCaptureService extends Service {
    public static final String ACTION_START = "com.cineflow.app.ACTION_START_AUDIO_CAPTURE";
    public static final String ACTION_STOP = "com.cineflow.app.ACTION_STOP_AUDIO_CAPTURE";
    public static final String EXTRA_MODE = "mode";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_PROJECTION_DATA = "projectionData";

    private static final String CHANNEL_ID = "cineflow_audio_capture";
    private static final int NOTIFICATION_ID = 4201;
    private static final int SAMPLE_RATE = 16000;
    private static final int FRAME_SAMPLES = 1024; // 64 ms per frame

    public interface CaptureListener {
        void onChunkBase64(String pcm16Base64, String activeMode);
        void onRms(float normalizedLevel);
        void onStatus(String activeMode, String message);
        void onError(String errorMessage);
        void onStopped();
    }

    private static volatile CaptureListener sListener;

    public static void setListener(CaptureListener listener) {
        sListener = listener;
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaProjection mediaProjection;
    private MediaProjection.Callback projectionCallback;
    private AudioRecord audioRecord;
    private Thread captureThread;
    private volatile boolean isRunning = false;
    private volatile String activeMode = "playback";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopCaptureInternal();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(intent.getAction())) {
            String requestedMode = intent.getStringExtra(EXTRA_MODE);
            if (requestedMode == null || requestedMode.isEmpty()) {
                requestedMode = "playback";
            }
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
            Intent projectionData = intent.getParcelableExtra(EXTRA_PROJECTION_DATA);

            stopCaptureInternal();

            // CRITICAL for Android 14/15 (HyperOS 2): startForeground with FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            // MUST be called BEFORE mediaProjectionManager.getMediaProjection(...)!
            if ("playback".equals(requestedMode) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && projectionData != null) {
                try {
                    startAsMediaProjectionForeground();
                    startPlaybackCapture(resultCode, projectionData);
                } catch (Exception e) {
                    notifyStatus("mic", "Không thể bật thu âm nội bộ (" + e.getMessage() + "), tự chuyển sang Micro không dừng phim...");
                    stopForegroundCompat();
                    startMicCapture();
                }
            } else {
                startMicCapture();
            }
        }

        return START_NOT_STICKY;
    }

    private void startAsMediaProjectionForeground() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "CineFlow Dịch Lời Thoại Phim",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Đang thu âm thanh phim nội bộ để dịch phụ đề theo thời gian thực");
            channel.setSound(null, null);
            channel.enableVibration(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("CineFlow đang nghe & dịch lời thoại phim")
                .setContentText("Thu âm thanh nội bộ trực tiếp • Không làm dừng phim")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {
        }
    }

    @SuppressLint("MissingPermission")
    private void startPlaybackCapture(int resultCode, Intent projectionData) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            startMicCapture();
            return;
        }

        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            startMicCapture();
            return;
        }

        mediaProjection = mpm.getMediaProjection(resultCode, projectionData);
        if (mediaProjection == null) {
            startMicCapture();
            return;
        }

        // MANDATORY on Android 14+: must register a MediaProjection.Callback BEFORE starting capture!
        projectionCallback = new MediaProjection.Callback() {
            @Override
            public void onStop() {
                if (isRunning && "playback".equals(activeMode)) {
                    stopCaptureInternal();
                    stopSelf();
                }
            }
        };
        mediaProjection.registerCallback(projectionCallback, mainHandler);

        AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .build();

        AudioFormat format = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .build();

        int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferSize = Math.max(minBuf * 2, FRAME_SAMPLES * 4);

        AudioRecord rec = new AudioRecord.Builder()
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufferSize)
                .setAudioPlaybackCaptureConfig(config)
                .build();

        if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
            rec.release();
            notifyStatus("mic", "Thiết bị không khởi tạo được thu âm nội bộ, chuyển sang Micro (không dừng phim)...");
            stopCaptureInternal();
            startMicCapture();
            return;
        }

        audioRecord = rec;
        activeMode = "playback";
        startCaptureLoop("playback");
    }

    @SuppressLint("MissingPermission")
    private void startMicCapture() {
        int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferSize = Math.max(minBuf * 2, FRAME_SAMPLES * 4);

        AudioRecord rec = null;
        int[] sources = new int[]{
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                MediaRecorder.AudioSource.MIC
        };
        for (int src : sources) {
            try {
                AudioRecord candidate = new AudioRecord(
                        src,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufferSize
                );
                if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                    rec = candidate;
                    break;
                } else {
                    candidate.release();
                }
            } catch (Exception ignored) {
            }
        }

        if (rec == null) {
            notifyError("Không thể mở bộ thu âm thanh trên điện thoại. Hãy kiểm tra quyền Microphone.");
            stopSelf();
            return;
        }

        audioRecord = rec;
        activeMode = "mic";
        startCaptureLoop("mic");
    }

    private void startCaptureLoop(final String mode) {
        final AudioRecord rec = audioRecord;
        if (rec == null) return;

        isRunning = true;
        try {
            rec.startRecording();
        } catch (Exception e) {
            isRunning = false;
            notifyError("Không thể bắt đầu thu âm thanh: " + e.getMessage());
            stopCaptureInternal();
            stopSelf();
            return;
        }

        if ("playback".equals(mode)) {
            notifyStatus("playback", "Đang nghe âm thanh nội bộ trong phim (Không dừng video)...");
        } else {
            notifyStatus("mic", "Đang nghe âm thanh qua Micro loa ngoài (Không dừng video)...");
        }

        captureThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);

            short[] rawFrame = new short[FRAME_SAMPLES];
            short[] filteredFrame = new short[FRAME_SAMPLES];

            // 1-pole High-pass filter (~110Hz at 16kHz) to strip booming anime battle bass while keeping voices crisp
            final float hpAlpha = 0.958f;
            float prevIn = 0f;
            float prevOut = 0f;

            // Adaptive VAD parameters (aligned with PC v1.0.5)
            final float baseThreshold = "playback".equals(mode) ? 0.011f : 0.016f;
            final long silenceFlushMs = 380L;
            final long maxUtteranceMs = 3400L;
            final long minUtteranceMs = 650L;
            final int preRollFrames = 4; // ~256ms pre-roll
            final int overlapFrames = 4; // ~256ms tail overlap for continuous dialogue
            final int maxSpeechBytes = SAMPLE_RATE * 4 * 2; // defensive cap: 4s of 16-bit mono

            float noiseFloor = "playback".equals(mode) ? 0.007f : 0.012f;
            boolean isSpeaking = false;
            long speechStartedAt = 0L;
            long lastVoiceAt = 0L;
            long lastRmsEmitAt = 0L;

            ArrayDeque<byte[]> preRollQueue = new ArrayDeque<>(preRollFrames + 2);
            ArrayDeque<byte[]> recentSpeechFrames = new ArrayDeque<>(overlapFrames + 2);
            ByteArrayOutputStream speechBuf = new ByteArrayOutputStream(SAMPLE_RATE * 2 * 2);

            while (isRunning) {
                int read;
                try {
                    read = rec.read(rawFrame, 0, FRAME_SAMPLES);
                } catch (Exception e) {
                    break;
                }
                if (read <= 0) {
                    try {
                        Thread.sleep(15);
                    } catch (InterruptedException ignored) {
                        break;
                    }
                    continue;
                }

                double sumSq = 0.0;
                byte[] frameBytes = new byte[read * 2];
                for (int i = 0; i < read; i++) {
                    float x = rawFrame[i] / 32768f;
                    float y = hpAlpha * (prevOut + x - prevIn);
                    prevIn = x;
                    prevOut = y;

                    if (y > 1f) y = 1f;
                    else if (y < -1f) y = -1f;

                    sumSq += y * y;
                    short s = (short) Math.round(y * 32767f);
                    filteredFrame[i] = s;
                    frameBytes[i * 2] = (byte) (s & 0xFF);
                    frameBytes[i * 2 + 1] = (byte) ((s >>> 8) & 0xFF);
                }

                float rms = (float) Math.sqrt(sumSq / read);
                long now = System.currentTimeMillis();

                if (now - lastRmsEmitAt >= 90L) {
                    lastRmsEmitAt = now;
                    float level = Math.min(1f, rms * 11f);
                    notifyRms(level);
                }

                if (!isSpeaking) {
                    noiseFloor = noiseFloor * 0.96f + rms * 0.04f;
                } else {
                    noiseFloor = Math.min(noiseFloor, rms * 0.9f + noiseFloor * 0.1f);
                }
                float dynamicThreshold = Math.max(baseThreshold, Math.min(0.055f, noiseFloor * 1.58f));

                if (rms >= dynamicThreshold) {
                    if (!isSpeaking) {
                        isSpeaking = true;
                        speechStartedAt = now;
                        speechBuf.reset();
                        recentSpeechFrames.clear();
                        while (!preRollQueue.isEmpty()) {
                            byte[] pr = preRollQueue.pollFirst();
                            if (pr != null) {
                                speechBuf.write(pr, 0, pr.length);
                            }
                        }
                    }
                    lastVoiceAt = now;
                    if (speechBuf.size() < maxSpeechBytes) {
                        speechBuf.write(frameBytes, 0, frameBytes.length);
                    }
                    recentSpeechFrames.addLast(frameBytes);
                    while (recentSpeechFrames.size() > overlapFrames) {
                        recentSpeechFrames.pollFirst();
                    }
                } else if (isSpeaking) {
                    if (speechBuf.size() < maxSpeechBytes) {
                        speechBuf.write(frameBytes, 0, frameBytes.length);
                    }
                    recentSpeechFrames.addLast(frameBytes);
                    while (recentSpeechFrames.size() > overlapFrames) {
                        recentSpeechFrames.pollFirst();
                    }
                    long silenceDur = now - lastVoiceAt;
                    long totalDur = now - speechStartedAt;
                    if (silenceDur >= silenceFlushMs && totalDur >= minUtteranceMs) {
                        byte[] payload = speechBuf.toByteArray();
                        speechBuf.reset();
                        recentSpeechFrames.clear();
                        isSpeaking = false;
                        emitPcmChunk(payload, mode);
                    }
                } else {
                    preRollQueue.addLast(frameBytes);
                    while (preRollQueue.size() > preRollFrames) {
                        preRollQueue.pollFirst();
                    }
                }

                if (isSpeaking && (now - speechStartedAt) >= maxUtteranceMs) {
                    byte[] payload = speechBuf.toByteArray();
                    speechBuf.reset();
                    for (byte[] tail : recentSpeechFrames) {
                        speechBuf.write(tail, 0, tail.length);
                    }
                    speechStartedAt = now - 240L;
                    emitPcmChunk(payload, mode);
                }
            }
        }, "CineFlowAudioCapture");
        captureThread.start();
    }

    private void emitPcmChunk(byte[] pcmBytes, String mode) {
        // Require at least ~0.55s of 16kHz 16-bit audio
        if (pcmBytes == null || pcmBytes.length < (SAMPLE_RATE * 2 * 55) / 100) return;
        String b64 = Base64.encodeToString(pcmBytes, Base64.NO_WRAP);
        CaptureListener listener = sListener;
        if (listener != null) {
            listener.onChunkBase64(b64, mode);
        }
    }

    private void notifyRms(float level) {
        CaptureListener listener = sListener;
        if (listener != null) {
            listener.onRms(level);
        }
    }

    private void notifyStatus(String mode, String message) {
        CaptureListener listener = sListener;
        if (listener != null) {
            listener.onStatus(mode, message);
        }
    }

    private void notifyError(String message) {
        CaptureListener listener = sListener;
        if (listener != null) {
            listener.onError(message);
        }
    }

    private void stopCaptureInternal() {
        boolean wasRunning = isRunning;
        isRunning = false;

        if (audioRecord != null) {
            try {
                audioRecord.stop();
            } catch (Exception ignored) {
            }
            try {
                audioRecord.release();
            } catch (Exception ignored) {
            }
            audioRecord = null;
        }

        if (captureThread != null) {
            try {
                captureThread.interrupt();
                captureThread.join(300);
            } catch (Exception ignored) {
            }
            captureThread = null;
        }

        if (mediaProjection != null) {
            try {
                if (projectionCallback != null) {
                    mediaProjection.unregisterCallback(projectionCallback);
                }
            } catch (Exception ignored) {
            }
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {
            }
            mediaProjection = null;
            projectionCallback = null;
        }

        stopForegroundCompat();

        if (wasRunning) {
            CaptureListener listener = sListener;
            if (listener != null) {
                listener.onStopped();
            }
        }
    }

    @Override
    public void onDestroy() {
        stopCaptureInternal();
        super.onDestroy();
    }
}
