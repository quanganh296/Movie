package com.cineflow.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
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

    // Native top-level Movie WebView (eliminates iframe X-Frame-Options / ERR_BLOCKED_BY_RESPONSE & black video!)
    private WebView movieWebView;
    private FrameLayout fullscreenContainer;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private boolean movieWebViewVisible = false;
    private boolean blockPopups = true;
    private String currentMovieUrl = "";

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView capWebView = this.bridge.getWebView();
            capWebView.getSettings().setMediaPlaybackRequiresUserGesture(false);
            capWebView.getSettings().setDomStorageEnabled(true);
            capWebView.addJavascriptInterface(new AndroidSpeechBridge(), "AndroidSpeech");
            capWebView.addJavascriptInterface(new AndroidBrowserBridge(), "AndroidBrowser");
        }
    }

    private void emitEventToReact(String eventName, JSONObject detail) {
        mainHandler.post(() -> {
            if (bridge == null || bridge.getWebView() == null) return;
            try {
                String js = "window.dispatchEvent(new CustomEvent('" + eventName + "', { detail: " + detail.toString() + " }));";
                bridge.getWebView().evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    private void emitSpeechEvent(String type, String text) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("text", text == null ? "" : text);
            emitEventToReact("cineflow-android-speech", obj);
        } catch (Exception ignored) {
        }
    }

    private void emitBrowserEvent(String type, JSONObject extra) {
        try {
            JSONObject obj = extra != null ? extra : new JSONObject();
            obj.put("type", type);
            emitEventToReact("cineflow-android-browser", obj);
        } catch (Exception ignored) {
        }
    }

    // =========================================================================
    // NATIVE TOP-LEVEL MOVIE WEBVIEW (Fixes YouTube & animehay17.site playback!)
    // =========================================================================

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private void ensureMovieWebView() {
        if (movieWebView != null) return;
        if (bridge == null || bridge.getWebView() == null) return;

        ViewGroup parent = (ViewGroup) bridge.getWebView().getParent();
        if (parent == null) return;

        WebView wv = new WebView(this);
        wv.setBackgroundColor(Color.BLACK);
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        wv.setVisibility(View.GONE);

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(true);

        // Clean modern Chrome Mobile UA (remove '; wv' token so YouTube & streaming players never block it!)
        String defaultUa = settings.getUserAgentString();
        String cleanUa = defaultUa != null
                ? defaultUa.replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s*", "")
                : "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
        settings.setUserAgentString(cleanUa);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(wv, true);

        wv.addJavascriptInterface(new MoviePageBridge(), "__CineFlowMobileBridge");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    String targetUrl = uri.toString();
                    // Block obvious ad/popup/betting redirect domains if popup blocker is active
                    if (blockPopups && request.isForMainFrame() && isLikelyAdRedirect(targetUrl, view.getUrl())) {
                        emitBrowserEvent("popup-blocked", null);
                        return true;
                    }
                    return false; // Load inside this native WebView!
                }
                // Block intent:// / market:// ad hijacks cleanly
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                currentMovieUrl = url != null ? url : "";
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("url", currentMovieUrl);
                    obj.put("title", view.getTitle() != null ? view.getTitle() : "");
                    obj.put("canGoBack", view.canGoBack());
                    obj.put("canGoForward", view.canGoForward());
                    emitBrowserEvent("navigated", obj);
                } catch (Exception ignored) {
                }
                injectMobileBridgeScript(view);
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                // Block spam ad popups on streaming websites!
                if (blockPopups) {
                    emitBrowserEvent("popup-blocked", null);
                    return false;
                }
                return false;
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                super.onReceivedTitle(view, title);
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("title", title != null ? title : "");
                    obj.put("url", view.getUrl() != null ? view.getUrl() : "");
                    emitBrowserEvent("title", obj);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customFullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customFullscreenView = view;
                customViewCallback = callback;

                if (fullscreenContainer == null) {
                    fullscreenContainer = new FrameLayout(MainActivity.this);
                    fullscreenContainer.setBackgroundColor(Color.BLACK);
                }
                fullscreenContainer.removeAllViews();
                fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                ViewGroup rootDecor = (ViewGroup) getWindow().getDecorView();
                if (fullscreenContainer.getParent() == null) {
                    rootDecor.addView(fullscreenContainer, new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                    ));
                }
                fullscreenContainer.setVisibility(View.VISIBLE);
            }

            @Override
            public void onHideCustomView() {
                if (customFullscreenView == null) return;
                if (fullscreenContainer != null) {
                    fullscreenContainer.setVisibility(View.GONE);
                    fullscreenContainer.removeAllViews();
                }
                customFullscreenView = null;
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
            }
        });

        ViewGroup.MarginLayoutParams lp = new ViewGroup.MarginLayoutParams(1, 1);
        parent.addView(wv, lp);
        movieWebView = wv;
    }

    private boolean isLikelyAdRedirect(String targetUrl, String currentUrl) {
        if (targetUrl == null) return false;
        String lower = targetUrl.toLowerCase();
        if (lower.contains("doubleclick.net") || lower.contains("googlesyndication")
                || lower.contains("popads") || lower.contains("propellerads")
                || lower.contains("exoclick") || lower.contains("adsterra")
                || lower.contains("bet88") || lower.contains("kubet")
                || lower.contains("1xbet") || lower.contains("shopee.vn/universal-link")) {
            return true;
        }
        return false;
    }

    private void injectMobileBridgeScript(WebView view) {
        String js =
                "(function(){" +
                "if(window.__cfMobBridge)return;window.__cfMobBridge=true;" +
                "var lastCap='';var lastAt=0;var focused=null;var focusOn=false;var maskOn=false;" +
                "var CAP_SELS=['.ytp-caption-segment','.player-timedtext span','.bpx-player-subtitle-panel-text','.vjs-text-track-cue>div','.jw-text-track-cue','.plyr__caption','.art-subtitle','.dplayer-subtitle','[class*=\"subtitle-text\"]','[class*=\"caption-text\"]'];" +
                "var WRAP_SELS=['#movie_player','.html5-video-player','.bpx-player-container','.video-js','.jwplayer','.plyr','.art-video-player','.dplayer','#player','.player-container','.video-player','#video-player','.watching-player'];" +
                "function bestVid(){var vs=document.querySelectorAll('video'),b=null,bs=-1;for(var i=0;i<vs.length;i++){var v=vs[i],r=v.getBoundingClientRect(),sc=r.width*r.height+((!v.paused&&!v.ended&&v.readyState>=2)?2e6:0)+(v.duration>10?5e5:0);if(sc>bs){bs=sc;b=v;}}return b;}" +
                "function bestIframe(){var fs=document.querySelectorAll('iframe'),b=null,bs=0;for(var i=0;i<fs.length;i++){var f=fs[i],r=f.getBoundingClientRect();if(r.width<240||r.height<140)continue;var s=(f.src||'').toLowerCase();if(/doubleclick|adservice|facebook|disqus|comment/.test(s))continue;var sc=r.width*r.height+(/embed|player|stream|video|m3u8|hls|hydrax|abyss|youtube|vimeo|ok\\.ru/.test(s)?1.5e6:0)+(f.hasAttribute('allowfullscreen')?6e5:0);if(sc>bs){bs=sc;b=f;}}return b;}" +
                "function findTarget(){var v=bestVid();if(v){for(var i=0;i<WRAP_SELS.length;i++){var m=v.closest(WRAP_SELS[i]);if(m&&m!==document.body)return m;}return v;}return bestIframe();}" +
                "window.__cfToggleFocus=function(en){" +
                "  var old=document.getElementById('__cf_mob_focus');if(old)old.remove();" +
                "  if(focused){focused.removeAttribute('data-cf-f');focused=null;}" +
                "  document.querySelectorAll('[data-cf-a]').forEach(function(e){e.removeAttribute('data-cf-a');});" +
                "  focusOn=false;" +
                "  if(!en){try{window.__CineFlowMobileBridge.onFocusChanged(false);}catch(e){}return;}" +
                "  var t=findTarget();if(!t){try{window.__CineFlowMobileBridge.onFocusChanged(false);}catch(e){}return;}" +
                "  focused=t;t.setAttribute('data-cf-f','1');focusOn=true;" +
                "  var p=t.parentElement;while(p&&p!==document.documentElement){p.setAttribute('data-cf-a','1');p=p.parentElement;}" +
                "  var st=document.createElement('style');st.id='__cf_mob_focus';" +
                "  st.textContent='html,body{overflow:hidden!important;background:#000!important;}[data-cf-a]{transform:none!important;filter:none!important;overflow:visible!important;z-index:auto!important;}[data-cf-f]{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;z-index:2147483647!important;background:#000!important;}[data-cf-f] video{width:100%!important;height:100%!important;object-fit:contain!important;}';" +
                "  (document.head||document.documentElement).appendChild(st);" +
                "  try{window.__CineFlowMobileBridge.onFocusChanged(true);}catch(e){}" +
                "};" +
                "window.__cfToggleMask=function(en){" +
                "  var old=document.getElementById('__cf_mob_mask');if(old)old.remove();maskOn=false;" +
                "  if(!en){try{window.__CineFlowMobileBridge.onMaskChanged(false);}catch(e){}return;}" +
                "  var t=findTarget();if(!t){try{window.__CineFlowMobileBridge.onMaskChanged(false);}catch(e){}return;}" +
                "  maskOn=true;var m=document.createElement('div');m.id='__cf_mob_mask';" +
                "  m.style.cssText='position:fixed;pointer-events:none;z-index:2147483646;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);background:linear-gradient(to top,rgba(6,8,15,0.92),rgba(6,8,15,0.72) 65%,rgba(6,8,15,0));border-radius:8px;';" +
                "  (document.body||document.documentElement).appendChild(m);" +
                "  function sync(){if(!maskOn)return;var el=findTarget();if(!el)return;var r=el.getBoundingClientRect();var mh=Math.max(30,Math.round(r.height*0.14));var bo=Math.round(r.height*0.06);m.style.left=Math.round(r.left+r.width*0.08)+'px';m.style.width=Math.round(r.width*0.84)+'px';m.style.top=Math.round(r.bottom-bo-mh)+'px';m.style.height=mh+'px';}" +
                "  sync();var iv=setInterval(function(){if(!maskOn||!document.getElementById('__cf_mob_mask')){clearInterval(iv);return;}sync();},700);" +
                "  try{window.__CineFlowMobileBridge.onMaskChanged(true);}catch(e){}" +
                "};" +
                "window.__cfSeek=function(sec){var v=bestVid();if(v&&isFinite(sec))v.currentTime=Math.max(0,sec);};" +
                "setInterval(function(){" +
                "  var v=bestVid();var hasI=!v&&!!bestIframe();var playing=!!(v&&!v.paused&&!v.ended&&v.readyState>=2);" +
                "  try{window.__CineFlowMobileBridge.onVideoState(!!(v||hasI),!!v,playing,v&&isFinite(v.currentTime)?v.currentTime:0,v&&isFinite(v.duration)?v.duration:0,document.title||'',location.href,focusOn,maskOn);}catch(e){}" +
                "  for(var i=0;i<CAP_SELS.length;i++){var ns=document.querySelectorAll(CAP_SELS[i]);if(!ns.length)continue;var ps=[];for(var j=0;j<ns.length;j++){var tx=(ns[j].innerText||'').trim();if(tx)ps.push(tx);}if(ps.length){var c=Array.from(new Set(ps)).join(' ').trim();var now=Date.now();if(c&&(c!==lastCap||now-lastAt>2500)){lastCap=c;lastAt=now;try{window.__CineFlowMobileBridge.onCaption(c,v&&isFinite(v.currentTime)?v.currentTime:0);}catch(e){}}break;}}" +
                "},900);" +
                "})();";
        view.evaluateJavascript(js, null);
    }

    private class MoviePageBridge {
        @JavascriptInterface
        public void onVideoState(boolean hasVideo, boolean hasDirectVideo, boolean isPlaying,
                                 double currentTime, double duration, String title, String url,
                                 boolean focusOn, boolean maskOn) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("hasVideo", hasVideo);
                obj.put("hasDirectVideo", hasDirectVideo);
                obj.put("hasVideoIframe", hasVideo && !hasDirectVideo);
                obj.put("isPlaying", isPlaying);
                obj.put("currentTime", currentTime);
                obj.put("duration", duration);
                obj.put("title", title != null ? title : "");
                obj.put("url", url != null ? url : "");
                obj.put("cinemaFocusEnabled", focusOn);
                obj.put("hardsubMaskEnabled", maskOn);
                emitBrowserEvent("video-state", obj);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void onCaption(String text, double currentTime) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("text", text != null ? text : "");
                obj.put("currentTime", currentTime);
                emitBrowserEvent("caption", obj);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void onFocusChanged(boolean enabled) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("enabled", enabled);
                emitBrowserEvent("focus-changed", obj);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void onMaskChanged(boolean enabled) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("enabled", enabled);
                emitBrowserEvent("mask-changed", obj);
            } catch (Exception ignored) {
            }
        }
    }

    private class AndroidBrowserBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void loadUrl(String url) {
            if (url == null || url.trim().isEmpty()) return;
            mainHandler.post(() -> {
                ensureMovieWebView();
                if (movieWebView == null) return;
                currentMovieUrl = url.trim();
                movieWebView.loadUrl(currentMovieUrl);
            });
        }

        @JavascriptInterface
        public void setBounds(float x, float y, float width, float height) {
            mainHandler.post(() -> {
                ensureMovieWebView();
                if (movieWebView == null || bridge == null || bridge.getWebView() == null) return;
                float density = getResources().getDisplayMetrics().density;
                int baseLeft = bridge.getWebView().getLeft();
                int baseTop = bridge.getWebView().getTop();

                int leftPx = baseLeft + Math.round(x * density);
                int topPx = baseTop + Math.round(y * density);
                int wPx = Math.max(1, Math.round(width * density));
                int hPx = Math.max(1, Math.round(height * density));

                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) movieWebView.getLayoutParams();
                if (lp.width != wPx || lp.height != hPx || lp.leftMargin != leftPx || lp.topMargin != topPx) {
                    lp.width = wPx;
                    lp.height = hPx;
                    lp.leftMargin = leftPx;
                    lp.topMargin = topPx;
                    movieWebView.setLayoutParams(lp);
                }
                if (movieWebViewVisible && wPx > 10 && hPx > 10) {
                    if (movieWebView.getVisibility() != View.VISIBLE) {
                        movieWebView.setVisibility(View.VISIBLE);
                    }
                    movieWebView.bringToFront();
                }
            });
        }

        @JavascriptInterface
        public void setVisible(boolean visible) {
            mainHandler.post(() -> {
                movieWebViewVisible = visible;
                if (movieWebView == null) return;
                movieWebView.setVisibility(visible ? View.VISIBLE : View.GONE);
                if (visible) {
                    movieWebView.bringToFront();
                }
            });
        }

        @JavascriptInterface
        public void goBack() {
            mainHandler.post(() -> {
                if (movieWebView != null && movieWebView.canGoBack()) {
                    movieWebView.goBack();
                }
            });
        }

        @JavascriptInterface
        public void goForward() {
            mainHandler.post(() -> {
                if (movieWebView != null && movieWebView.canGoForward()) {
                    movieWebView.goForward();
                }
            });
        }

        @JavascriptInterface
        public void reload() {
            mainHandler.post(() -> {
                if (movieWebView != null) {
                    movieWebView.reload();
                }
            });
        }

        @JavascriptInterface
        public void setPopupBlocker(boolean enabled) {
            blockPopups = enabled;
        }

        @JavascriptInterface
        public void toggleCinemaFocus(boolean enabled) {
            mainHandler.post(() -> {
                if (movieWebView != null) {
                    movieWebView.evaluateJavascript("window.__cfToggleFocus&&window.__cfToggleFocus(" + enabled + ");", null);
                }
            });
        }

        @JavascriptInterface
        public void toggleHardsubMask(boolean enabled) {
            mainHandler.post(() -> {
                if (movieWebView != null) {
                    movieWebView.evaluateJavascript("window.__cfToggleMask&&window.__cfToggleMask(" + enabled + ");", null);
                }
            });
        }

        @JavascriptInterface
        public void seekVideo(double sec) {
            mainHandler.post(() -> {
                if (movieWebView != null) {
                    movieWebView.evaluateJavascript("window.__cfSeek&&window.__cfSeek(" + sec + ");", null);
                }
            });
        }
    }

    // =========================================================================
    // NATIVE ANDROID SPEECH RECOGNIZER (100% Free, Zero API Key)
    // =========================================================================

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
    public void onBackPressed() {
        if (customFullscreenView != null && movieWebView != null) {
            if (customViewCallback != null) customViewCallback.onCustomViewHidden();
            return;
        }
        if (movieWebView != null && movieWebViewVisible && movieWebView.getVisibility() == View.VISIBLE && movieWebView.canGoBack()) {
            movieWebView.goBack();
            return;
        }
        super.onBackPressed();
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
        if (movieWebView != null) {
            try {
                movieWebView.stopLoading();
                movieWebView.destroy();
            } catch (Exception ignored) {
            }
            movieWebView = null;
        }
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
