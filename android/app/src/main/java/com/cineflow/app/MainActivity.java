package com.cineflow.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;
import java.util.ArrayList;

public class MainActivity extends BridgeActivity {
    private static final int AUDIO_PERMISSION_REQUEST_CODE = 1001;

    private SpeechRecognizer speechRecognizer;
    private boolean keepListening = false;
    private String currentLang = "en-US";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep Capacitor's BridgeWebChromeClient intact (handles file uploads & WebRTC permissions)
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
            this.bridge.getWebView().getSettings().setDomStorageEnabled(true);
            this.bridge.getWebView().addJavascriptInterface(new AndroidSpeechBridge(), "AndroidSpeech");
        }
    }

    private void emitSpeechEvent(String type, String text) {
        mainHandler.post(() -> {
            if (bridge == null || bridge.getWebView() == null) return;
            try {
                JSONObject obj = new JSONObject();
                obj.put("type", type);
                obj.put("text", text == null ? "" : text);
                String js = "window.dispatchEvent(new CustomEvent('cineflow-android-speech', { detail: " + obj.toString() + " }));";
                bridge.getWebView().evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    private void startRecognizerInternal() {
        mainHandler.post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                keepListening = false;
                emitSpeechEvent("error", "Thiết bị Android chưa bật dịch vụ nhận diện giọng nói Google.");
                return;
            }

            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        AUDIO_PERMISSION_REQUEST_CODE
                );
                emitSpeechEvent("status", "Đang xin quyền Microphone trên điện thoại...");
                return;
            }

            if (speechRecognizer == null) {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {
                        emitSpeechEvent("status", "listening");
                    }
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {
                        float norm = Math.max(0f, Math.min(1f, (rmsdB + 2f) / 12f));
                        emitSpeechEvent("rms", String.valueOf(norm));
                    }
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onError(int error) {
                        if (!keepListening) return;
                        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                            keepListening = false;
                            emitSpeechEvent("error", "Chưa cấp quyền Microphone cho CineFlow.");
                            return;
                        }
                        // Gracefully restart on no-speech / timeout / busy errors during movie pauses
                        mainHandler.postDelayed(() -> {
                            if (keepListening) startRecognizerInternal();
                        }, 450);
                    }
                    @Override public void onResults(Bundle results) {
                        ArrayList<String> matches = results != null
                                ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                : null;
                        if (matches != null && !matches.isEmpty() && matches.get(0) != null && !matches.get(0).trim().isEmpty()) {
                            emitSpeechEvent("final", matches.get(0).trim());
                        }
                        if (keepListening) {
                            mainHandler.postDelayed(() -> {
                                if (keepListening) startRecognizerInternal();
                            }, 200);
                        }
                    }
                    @Override public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches = partialResults != null
                                ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                : null;
                        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                            emitSpeechEvent("partial", matches.get(0).trim());
                        }
                    }
                    @Override public void onEvent(int eventType, Bundle params) {}
                });
            }

            try {
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, currentLang);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, currentLang);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                speechRecognizer.startListening(intent);
            } catch (Exception e) {
                emitSpeechEvent("error", "Không thể bật nhận diện giọng nói: " + e.getMessage());
            }
        });
    }

    private void stopRecognizerInternal() {
        keepListening = false;
        mainHandler.post(() -> {
            if (speechRecognizer != null) {
                try {
                    speechRecognizer.stopListening();
                    speechRecognizer.cancel();
                    speechRecognizer.destroy();
                } catch (Exception ignored) {
                }
                speechRecognizer = null;
            }
            emitSpeechEvent("status", "stopped");
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == AUDIO_PERMISSION_REQUEST_CODE && keepListening) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startRecognizerInternal();
            } else {
                keepListening = false;
                emitSpeechEvent("error", "Bạn chưa cấp quyền Microphone để nghe lời thoại phim.");
            }
        }
    }

    @Override
    public void onDestroy() {
        stopRecognizerInternal();
        super.onDestroy();
    }

    private class AndroidSpeechBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
        }

        @JavascriptInterface
        public void start(String lang) {
            currentLang = (lang == null || lang.trim().isEmpty()) ? "en-US" : lang.trim();
            keepListening = true;
            startRecognizerInternal();
        }

        @JavascriptInterface
        public void stop() {
            stopRecognizerInternal();
        }
    }
}
