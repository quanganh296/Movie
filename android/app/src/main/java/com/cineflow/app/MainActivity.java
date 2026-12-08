package com.cineflow.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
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
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions;
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
    private static final int AUDIO_PERMISSION_REQUEST_CODE = 1001;
    private static final int MEDIA_PROJECTION_REQUEST_CODE = 1002;
    private static final String CHROME_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService translateExecutor = Executors.newFixedThreadPool(4);

    // Zero-AudioFocus native audio capture state (replaces Google SpeechRecognizer which stole AudioFocus & paused video!)
    private String pendingCaptureMode = "playback";
    private boolean pendingStartAfterPermission = false;
    private boolean lastKnownVideoPlaying = false;
    private boolean resumeVideoAfterConsent = false;

    // Native top-level Movie WebView (eliminates iframe X-Frame-Options / ERR_BLOCKED_BY_RESPONSE & black video!)
    private WebView movieWebView;
    private OcrOverlayView ocrOverlayView;
    private FrameLayout fullscreenContainer;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private boolean movieWebViewVisible = false;
    private boolean blockPopups = true;
    private String currentMovieUrl = "";

    // Native On-Device Screen Subtitle OCR (PixelCopy + Google ML Kit Japanese/Chinese/Korean/Latin)
    private TextRecognizer mlkitLatin;
    private TextRecognizer mlkitJapanese;
    private TextRecognizer mlkitChinese;
    private TextRecognizer mlkitKorean;
    private byte[] prevOcrThumb;
    private boolean ocrOverlayVisible = false;
    private float ocrLeftRatio = 0.08f;
    private float ocrTopRatio = 0.72f;
    private float ocrWidthRatio = 0.84f;
    private float ocrHeightRatio = 0.22f;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep screen awake smoothly while watching movies & reading subtitles
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        MovieAudioCaptureService.setListener(new MovieAudioCaptureService.CaptureListener() {
            @Override
            public void onChunkBase64(String pcm16Base64, String activeMode) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("type", "chunk");
                    obj.put("pcm16Base64", pcm16Base64);
                    obj.put("mode", activeMode);
                    obj.put("sampleRate", 16000);
                    emitEventToReact("cineflow-android-audio", obj);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onRms(float normalizedLevel) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("type", "rms");
                    obj.put("level", normalizedLevel);
                    emitEventToReact("cineflow-android-audio", obj);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onStatus(String activeMode, String message) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("type", "status");
                    obj.put("mode", activeMode);
                    obj.put("message", message);
                    emitEventToReact("cineflow-android-audio", obj);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onError(String errorMessage) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("type", "error");
                    obj.put("message", errorMessage);
                    emitEventToReact("cineflow-android-audio", obj);
                } catch (Exception ignored) {
                }
            }

            @Override
            public void onStopped() {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("type", "stopped");
                    emitEventToReact("cineflow-android-audio", obj);
                } catch (Exception ignored) {
                }
            }
        });

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView capWebView = this.bridge.getWebView();
            capWebView.getSettings().setMediaPlaybackRequiresUserGesture(false);
            capWebView.getSettings().setDomStorageEnabled(true);
            capWebView.addJavascriptInterface(new AndroidAudioCaptureBridge(), "AndroidAudioCapture");
            capWebView.addJavascriptInterface(new AndroidTranslateBridge(), "AndroidTranslate");
            capWebView.addJavascriptInterface(new AndroidScreenOcrBridge(), "AndroidScreenOcr");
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

    private void emitBrowserEvent(String type, JSONObject extra) {
        try {
            JSONObject obj = extra != null ? extra : new JSONObject();
            obj.put("type", type);
            emitEventToReact("cineflow-android-browser", obj);
        } catch (Exception ignored) {
        }
    }

    private void emitAudioStatus(String mode, String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "status");
            obj.put("mode", mode);
            obj.put("message", message);
            emitEventToReact("cineflow-android-audio", obj);
        } catch (Exception ignored) {
        }
    }

    private void emitAudioError(String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", "error");
            obj.put("message", message);
            emitEventToReact("cineflow-android-audio", obj);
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
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Clean modern Chrome Mobile UA (remove '; wv' token so YouTube & streaming players never block it!)
        String defaultUa = settings.getUserAgentString();
        String cleanUa = defaultUa != null
                ? defaultUa.replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s*", "")
                : CHROME_UA;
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
                    if (blockPopups && request.isForMainFrame() && isLikelyAdRedirect(targetUrl, view.getUrl())) {
                        emitBrowserEvent("popup-blocked", null);
                        return true;
                    }
                    return false;
                }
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

        // Lightweight non-interactive dashed subtitle scan box overlay above movieWebView
        OcrOverlayView overlay = new OcrOverlayView(this);
        overlay.setVisibility(View.GONE);
        parent.addView(overlay, new ViewGroup.MarginLayoutParams(1, 1));
        ocrOverlayView = overlay;
    }

    private boolean isLikelyAdRedirect(String targetUrl, String currentUrl) {
        if (targetUrl == null) return false;
        String lower = targetUrl.toLowerCase();
        return lower.contains("doubleclick.net") || lower.contains("googlesyndication")
                || lower.contains("popads") || lower.contains("propellerads")
                || lower.contains("exoclick") || lower.contains("adsterra")
                || lower.contains("bet88") || lower.contains("kubet")
                || lower.contains("1xbet") || lower.contains("shopee.vn/universal-link");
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
                "window.__cfResumeIfPaused=function(){var v=bestVid();if(v&&v.paused&&!v.ended&&v.currentTime>0){try{v.play();}catch(e){}}};" +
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
            lastKnownVideoPlaying = isPlaying;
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
                    ViewGroup parent = (ViewGroup) movieWebView.getParent();
                    if (parent != null && parent.indexOfChild(movieWebView) != parent.getChildCount() - 1) {
                        movieWebView.bringToFront();
                    }
                }
                syncOcrOverlayBounds();
            });
        }

        @JavascriptInterface
        public void setVisible(boolean visible) {
            mainHandler.post(() -> {
                movieWebViewVisible = visible;
                if (movieWebView == null) return;
                movieWebView.setVisibility(visible ? View.VISIBLE : View.GONE);
                if (visible) {
                    movieWebView.onResume();
                    ViewGroup parent = (ViewGroup) movieWebView.getParent();
                    if (parent != null && parent.indexOfChild(movieWebView) != parent.getChildCount() - 1) {
                        movieWebView.bringToFront();
                    }
                }
                syncOcrOverlayBounds();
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
    // ZERO-AUDIOFOCUS NATIVE AUDIO CAPTURE BRIDGE (NEVER PAUSES MOVIE VIDEO!)
    // =========================================================================

    private void beginAudioCaptureFlow(String requestedMode) {
        mainHandler.post(() -> {
            pendingCaptureMode = (requestedMode == null || requestedMode.trim().isEmpty())
                    ? "playback"
                    : requestedMode.trim();

            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                pendingStartAfterPermission = true;
                resumeVideoAfterConsent = lastKnownVideoPlaying;
                emitAudioStatus(pendingCaptureMode, "Đang xin quyền thu âm thanh để nghe lời thoại phim...");
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        AUDIO_PERMISSION_REQUEST_CODE
                );
                return;
            }

            if ("playback".equals(pendingCaptureMode) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                if (mpm != null) {
                    resumeVideoAfterConsent = lastKnownVideoPlaying;
                    emitAudioStatus("playback", "Bấm 'Bắt đầu ngay' để thu âm thanh trực tiếp trong phim (không làm dừng phim)...");
                    startActivityForResult(mpm.createScreenCaptureIntent(), MEDIA_PROJECTION_REQUEST_CODE);
                    return;
                }
            }

            launchMicCaptureService();
        });
    }

    private void launchPlaybackCaptureService(int resultCode, Intent projectionData) {
        Intent svc = new Intent(this, MovieAudioCaptureService.class);
        svc.setAction(MovieAudioCaptureService.ACTION_START);
        svc.putExtra(MovieAudioCaptureService.EXTRA_MODE, "playback");
        svc.putExtra(MovieAudioCaptureService.EXTRA_RESULT_CODE, resultCode);
        svc.putExtra(MovieAudioCaptureService.EXTRA_PROJECTION_DATA, projectionData);
        ContextCompat.startForegroundService(this, svc);
        scheduleOneShotResumeIfNeeded();
    }

    private void launchMicCaptureService() {
        Intent svc = new Intent(this, MovieAudioCaptureService.class);
        svc.setAction(MovieAudioCaptureService.ACTION_START);
        svc.putExtra(MovieAudioCaptureService.EXTRA_MODE, "mic");
        startService(svc);
        scheduleOneShotResumeIfNeeded();
    }

    private void scheduleOneShotResumeIfNeeded() {
        if (!resumeVideoAfterConsent) return;
        resumeVideoAfterConsent = false;
        mainHandler.postDelayed(() -> {
            if (movieWebView != null) {
                movieWebView.evaluateJavascript("window.__cfResumeIfPaused&&window.__cfResumeIfPaused();", null);
            }
        }, 300);
    }

    private void stopAudioCaptureService() {
        pendingStartAfterPermission = false;
        resumeVideoAfterConsent = false;
        mainHandler.post(() -> {
            try {
                Intent svc = new Intent(this, MovieAudioCaptureService.class);
                svc.setAction(MovieAudioCaptureService.ACTION_STOP);
                startService(svc);
            } catch (Exception ignored) {
            }
        });
    }

    private class AndroidAudioCaptureBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public boolean supportsInternalCapture() {
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        }

        @JavascriptInterface
        public void start(String mode) {
            beginAudioCaptureFlow(mode);
        }

        @JavascriptInterface
        public void stop() {
            stopAudioCaptureService();
        }
    }

    // =========================================================================
    // NATIVE CORS-FREE MULTI-POOL HTTP TRANSLATOR (Android WebView never fails CORS!)
    // =========================================================================

    private String inferScriptSourceLang(String text, String fallback) {
        if (fallback != null && !fallback.isEmpty() && !"auto".equalsIgnoreCase(fallback)) {
            return fallback;
        }
        if (text == null) return "auto";
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c >= 0x3040 && c <= 0x30FF)) return "ja";
            if ((c >= 0xAC00 && c <= 0xD7AF) || (c >= 0x1100 && c <= 0x11FF)) return "ko";
            if (c >= 0x0E00 && c <= 0x0E7F) return "th";
            if (c >= 0x0400 && c <= 0x04FF) return "ru";
        }
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c >= 0x4E00 && c <= 0x9FFF) return "zh-CN";
            if ("ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵĂÂĐÊÔƠƯÀÁẢÃẠẰẮẲẴẶẦẤẨẪẬÈÉẺẼẸỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌỒỐỔỖỘỜỚỞỠỢÙÚỦŨỤỪỨỬỮỰỲÝỶỸỴ".indexOf(c) >= 0) {
                return "vi";
            }
        }
        return "auto";
    }

    private String httpGetString(String urlStr) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(3500);
            conn.setReadTimeout(4500);
            conn.setRequestProperty("User-Agent", CHROME_UA);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            InputStream is = conn.getInputStream();
            BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line);
            }
            br.close();
            return sb.toString();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String[] queryGoogleDictNative(String base, String text, String sl, String tl) throws Exception {
        String url = base + "?client=dict-chrome-ex&sl="
                + URLEncoder.encode(sl, "UTF-8")
                + "&tl=" + URLEncoder.encode(tl, "UTF-8")
                + "&q=" + URLEncoder.encode(text, "UTF-8");
        String body = httpGetString(url);
        JSONArray arr = new JSONArray(body);
        String translated = "";
        String detected = sl;
        if (arr.length() > 0) {
            Object first = arr.get(0);
            if (first instanceof String) {
                translated = (String) first;
            } else if (first instanceof JSONArray) {
                JSONArray inner = (JSONArray) first;
                if (inner.length() > 0) translated = inner.optString(0, "");
                if (inner.length() > 1) {
                    String det = inner.optString(1, "");
                    if (!det.isEmpty()) detected = det;
                }
            }
        }
        if (translated == null || translated.trim().isEmpty()) {
            throw new Exception("Empty dict result");
        }
        return new String[]{translated.trim(), detected};
    }

    private String[] queryGoogleGtxNative(String text, String sl, String tl) throws Exception {
        String url = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl="
                + URLEncoder.encode(sl, "UTF-8")
                + "&tl=" + URLEncoder.encode(tl, "UTF-8")
                + "&q=" + URLEncoder.encode(text, "UTF-8");
        String body = httpGetString(url);
        JSONArray root = new JSONArray(body);
        JSONArray segs = root.optJSONArray(0);
        StringBuilder sb = new StringBuilder();
        if (segs != null) {
            for (int i = 0; i < segs.length(); i++) {
                JSONArray seg = segs.optJSONArray(i);
                if (seg != null && seg.length() > 0) {
                    sb.append(seg.optString(0, ""));
                }
            }
        }
        String translated = sb.toString().trim();
        if (translated.isEmpty()) throw new Exception("Empty GTX result");
        String detected = root.optString(2, sl);
        return new String[]{translated, detected};
    }

    private String[] translateNativeResilient(String text, String sl, String tl) throws Exception {
        String[] endpoints = new String[]{
                "https://clients5.google.com/translate_a/t",
                "https://translate.googleapis.com/translate_a/t"
        };
        for (String ep : endpoints) {
            try {
                return queryGoogleDictNative(ep, text, sl, tl);
            } catch (Exception ignored) {
            }
        }
        try {
            return queryGoogleGtxNative(text, sl, tl);
        } catch (Exception ignored) {
        }
        String mmSource = "auto".equalsIgnoreCase(sl) ? "en" : sl;
        String mmUrl = "https://api.mymemory.translated.net/get?q="
                + URLEncoder.encode(text, "UTF-8")
                + "&langpair=" + URLEncoder.encode(mmSource + "|" + tl, "UTF-8");
        String mmBody = httpGetString(mmUrl);
        JSONObject mmJson = new JSONObject(mmBody);
        JSONObject respData = mmJson.optJSONObject("responseData");
        String translated = respData != null ? respData.optString("translatedText", "").trim() : "";
        if (translated.isEmpty()) throw new Exception("Empty MyMemory result");
        return new String[]{translated, mmSource};
    }

    private class AndroidTranslateBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void translate(String reqId, String text, String sourceLang, String targetLang, String prevContextLine) {
            translateExecutor.execute(() -> {
                JSONObject res = new JSONObject();
                try {
                    res.put("id", reqId);
                    String clean = text == null ? "" : text.trim();
                    if (clean.isEmpty()) {
                        res.put("translatedText", "");
                        emitEventToReact("cineflow-android-translate", res);
                        return;
                    }
                    String sl = inferScriptSourceLang(clean, sourceLang);
                    String tl = (targetLang == null || targetLang.trim().isEmpty()) ? "vi" : targetLang.trim();

                    String[] out = null;
                    if (prevContextLine != null && !prevContextLine.trim().isEmpty()
                            && prevContextLine.length() <= 160 && clean.length() <= 140 && !clean.contains("\n")) {
                        try {
                            String[] combined = translateNativeResilient(prevContextLine.trim() + "\n" + clean, sl, tl);
                            String[] parts = combined[0].split("\\r?\\n");
                            if (parts.length >= 2) {
                                String lastLine = parts[parts.length - 1].trim();
                                if (!lastLine.isEmpty()) {
                                    out = new String[]{lastLine, combined[1]};
                                }
                            }
                        } catch (Exception ignored) {
                        }
                    }

                    if (out == null) {
                        out = translateNativeResilient(clean, sl, tl);
                    }
                    res.put("translatedText", out[0]);
                    res.put("detectedLang", out[1]);
                } catch (Exception e) {
                    try {
                        res.put("error", e.getMessage() != null ? e.getMessage() : "Translate failed");
                    } catch (Exception ignored) {
                    }
                }
                emitEventToReact("cineflow-android-translate", res);
            });
        }
    }

    // =========================================================================
    // NATIVE ANDROID VIDEO SCREEN SUBTITLE OCR (PixelCopy + Google ML Kit CJK)
    // =========================================================================

    private static class OcrOverlayView extends View {
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();

        OcrOverlayView(Context ctx) {
            super(ctx);
            setClickable(false);
            setFocusable(false);
            float d = ctx.getResources().getDisplayMetrics().density;
            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setColor(0xE622D3EE); // bright cyan guide border
            borderPaint.setStrokeWidth(2.2f * d);
            borderPaint.setPathEffect(new DashPathEffect(new float[]{10f * d, 6f * d}, 0f));

            fillPaint.setStyle(Paint.Style.FILL);
            fillPaint.setColor(0x1622D3EE);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float pad = borderPaint.getStrokeWidth();
            rect.set(pad, pad, getWidth() - pad, getHeight() - pad);
            float r = 10f * getResources().getDisplayMetrics().density;
            canvas.drawRoundRect(rect, r, r, fillPaint);
            canvas.drawRoundRect(rect, r, r, borderPaint);
        }
    }

    private void syncOcrOverlayBounds() {
        if (ocrOverlayView == null || movieWebView == null) return;
        if (!ocrOverlayVisible || !movieWebViewVisible || movieWebView.getVisibility() != View.VISIBLE) {
            ocrOverlayView.setVisibility(View.GONE);
            return;
        }
        ViewGroup.MarginLayoutParams wlp = (ViewGroup.MarginLayoutParams) movieWebView.getLayoutParams();
        if (wlp == null || wlp.width < 20 || wlp.height < 20) {
            ocrOverlayView.setVisibility(View.GONE);
            return;
        }
        int left = wlp.leftMargin + Math.round(wlp.width * ocrLeftRatio);
        int top = wlp.topMargin + Math.round(wlp.height * ocrTopRatio);
        int w = Math.max(24, Math.round(wlp.width * ocrWidthRatio));
        int h = Math.max(24, Math.round(wlp.height * ocrHeightRatio));

        ViewGroup.MarginLayoutParams olp = (ViewGroup.MarginLayoutParams) ocrOverlayView.getLayoutParams();
        if (olp.width != w || olp.height != h || olp.leftMargin != left || olp.topMargin != top) {
            olp.width = w;
            olp.height = h;
            olp.leftMargin = left;
            olp.topMargin = top;
            ocrOverlayView.setLayoutParams(olp);
        }
        if (ocrOverlayView.getVisibility() != View.VISIBLE) {
            ocrOverlayView.setVisibility(View.VISIBLE);
        }
        ocrOverlayView.bringToFront();
    }

    private TextRecognizer getMlKitRecognizer(String language) {
        String low = language == null ? "auto" : language.toLowerCase().trim();
        if (low.startsWith("zh")) {
            if (mlkitChinese == null) {
                mlkitChinese = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
            }
            return mlkitChinese;
        }
        if (low.startsWith("ko")) {
            if (mlkitKorean == null) {
                mlkitKorean = TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());
            }
            return mlkitKorean;
        }
        if (low.startsWith("ja") || "auto".equals(low) || low.isEmpty()) {
            // Japanese recognizer accurately reads Japanese (Kanji/Hiragana/Katakana) AND Latin/English subtitles!
            if (mlkitJapanese == null) {
                mlkitJapanese = TextRecognition.getClient(new JapaneseTextRecognizerOptions.Builder().build());
            }
            return mlkitJapanese;
        }
        if (mlkitLatin == null) {
            mlkitLatin = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        }
        return mlkitLatin;
    }

    private boolean hasOcrBitmapChanged(Bitmap bmp, boolean force) {
        Bitmap small = Bitmap.createScaledBitmap(bmp, 48, 12, false);
        byte[] thumb = new byte[48 * 12];
        int[] pixels = new int[48 * 12];
        small.getPixels(pixels, 0, 48, 0, 0, 48, 12);
        small.recycle();
        for (int i = 0; i < pixels.length; i++) {
            int p = pixels[i];
            int r = (p >> 16) & 0xFF;
            int g = (p >> 8) & 0xFF;
            int b = p & 0xFF;
            thumb[i] = (byte) ((r * 30 + g * 59 + b * 11) / 100);
        }
        if (force || prevOcrThumb == null || prevOcrThumb.length != thumb.length) {
            prevOcrThumb = thumb;
            return true;
        }
        long diffSum = 0;
        int strong = 0;
        for (int i = 0; i < thumb.length; i++) {
            int d = Math.abs((thumb[i] & 0xFF) - (prevOcrThumb[i] & 0xFF));
            diffSum += d;
            if (d >= 26) strong++;
        }
        double meanDiff = (double) diffSum / thumb.length;
        double ratio = (double) strong / thumb.length;
        if (meanDiff < 3.5 && ratio < 0.025) {
            return false;
        }
        prevOcrThumb = thumb;
        return true;
    }

    private String cleanMobileOcrText(String raw) {
        if (raw == null) return "";
        String s = raw.replaceAll("\\r?\\n+", " ").trim();
        // Remove stray spaces between CJK characters
        s = s.replaceAll("(?<=[\\u3040-\\u30FF\\u4E00-\\u9FFF\\uAC00-\\uD7AF])\\s+(?=[\\u3040-\\u30FF\\u4E00-\\u9FFF\\uAC00-\\uD7AF])", "");
        s = s.replaceAll("\\s{2,}", " ").trim();
        return s;
    }

    private void emitOcrResult(String reqId, String text, String detectedLang, boolean unchanged, String imageBase64, String error) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("id", reqId);
            obj.put("text", text == null ? "" : text);
            obj.put("detectedLang", detectedLang == null ? "auto" : detectedLang);
            obj.put("unchanged", unchanged);
            if (imageBase64 != null) obj.put("imageBase64", imageBase64);
            if (error != null) obj.put("error", error);
            emitEventToReact("cineflow-android-ocr", obj);
        } catch (Exception ignored) {
        }
    }

    private void runOcrOnCapturedBitmap(String reqId, Bitmap bmp, String language, boolean force, boolean returnImageBase64) {
        if (bmp == null) {
            emitOcrResult(reqId, "", "auto", true, null, null);
            return;
        }
        if (!hasOcrBitmapChanged(bmp, force)) {
            bmp.recycle();
            emitOcrResult(reqId, "", "auto", true, null, null);
            return;
        }

        if (returnImageBase64) {
            try {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 85, baos);
                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                emitOcrResult(reqId, "", "auto", false, b64, null);
            } catch (Exception e) {
                emitOcrResult(reqId, "", "auto", true, null, e.getMessage());
            } finally {
                bmp.recycle();
            }
            return;
        }

        try {
            InputImage image = InputImage.fromBitmap(bmp, 0);
            TextRecognizer recognizer = getMlKitRecognizer(language);
            recognizer.process(image)
                    .addOnSuccessListener(visionText -> {
                        String cleaned = cleanMobileOcrText(visionText != null ? visionText.getText() : "");
                        String lang = inferScriptSourceLang(cleaned, language);
                        emitOcrResult(reqId, cleaned, lang, false, null, null);
                        bmp.recycle();
                    })
                    .addOnFailureListener(e -> {
                        emitOcrResult(reqId, "", "auto", false, null, e.getMessage());
                        bmp.recycle();
                    });
        } catch (Exception e) {
            bmp.recycle();
            emitOcrResult(reqId, "", "auto", false, null, e.getMessage());
        }
    }

    private class AndroidScreenOcrBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void setOverlayBox(boolean visible, float leftRatio, float topRatio, float widthRatio, float heightRatio) {
            mainHandler.post(() -> {
                ocrOverlayVisible = visible;
                ocrLeftRatio = Math.max(0f, Math.min(0.85f, leftRatio));
                ocrTopRatio = Math.max(0f, Math.min(0.88f, topRatio));
                ocrWidthRatio = Math.max(0.12f, Math.min(1f - ocrLeftRatio, widthRatio));
                ocrHeightRatio = Math.max(0.08f, Math.min(1f - ocrTopRatio, heightRatio));
                syncOcrOverlayBounds();
            });
        }

        @JavascriptInterface
        public void reset() {
            prevOcrThumb = null;
        }

        @JavascriptInterface
        public void scanRegion(String reqId, float leftRatio, float topRatio, float widthRatio, float heightRatio,
                               String language, boolean force, boolean returnImageBase64) {
            mainHandler.post(() -> {
                if (movieWebView == null || !movieWebViewVisible || movieWebView.getVisibility() != View.VISIBLE
                        || movieWebView.getWidth() < 24 || movieWebView.getHeight() < 24) {
                    emitOcrResult(reqId, "", "auto", true, null, null);
                    return;
                }

                int[] loc = new int[2];
                movieWebView.getLocationInWindow(loc);
                int wvW = movieWebView.getWidth();
                int wvH = movieWebView.getHeight();

                int inset = Math.round(4f * getResources().getDisplayMetrics().density);
                int cropX = Math.round(wvW * Math.max(0f, Math.min(0.9f, leftRatio))) + inset;
                int cropY = Math.round(wvH * Math.max(0f, Math.min(0.9f, topRatio))) + inset;
                int cropW = Math.max(24, Math.min(wvW - cropX, Math.round(wvW * Math.max(0.1f, widthRatio)) - inset * 2));
                int cropH = Math.max(24, Math.min(wvH - cropY, Math.round(wvH * Math.max(0.08f, heightRatio)) - inset * 2));

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && getWindow() != null) {
                    int winX = loc[0] + cropX;
                    int winY = loc[1] + cropY;
                    Rect srcRect = new Rect(winX, winY, winX + cropW, winY + cropH);
                    Bitmap bmp = Bitmap.createBitmap(cropW, cropH, Bitmap.Config.ARGB_8888);
                    try {
                        PixelCopy.request(getWindow(), srcRect, bmp, copyResult -> {
                            if (copyResult == PixelCopy.SUCCESS) {
                                runOcrOnCapturedBitmap(reqId, bmp, language, force, returnImageBase64);
                            } else {
                                bmp.recycle();
                                emitOcrResult(reqId, "", "auto", true, null, null);
                            }
                        }, mainHandler);
                    } catch (Exception e) {
                        bmp.recycle();
                        emitOcrResult(reqId, "", "auto", true, null, e.getMessage());
                    }
                } else {
                    try {
                        Bitmap full = Bitmap.createBitmap(wvW, wvH, Bitmap.Config.ARGB_8888);
                        Canvas c = new Canvas(full);
                        movieWebView.draw(c);
                        Bitmap cropped = Bitmap.createBitmap(full, cropX, cropY, cropW, cropH);
                        full.recycle();
                        runOcrOnCapturedBitmap(reqId, cropped, language, force, returnImageBase64);
                    } catch (Exception e) {
                        emitOcrResult(reqId, "", "auto", true, null, e.getMessage());
                    }
                }
            });
        }
    }

    // =========================================================================
    // ACTIVITY LIFECYCLE & PERMISSION / PROJECTION CALLBACKS
    // =========================================================================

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
        if (requestCode == AUDIO_PERMISSION_REQUEST_CODE && pendingStartAfterPermission) {
            pendingStartAfterPermission = false;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                beginAudioCaptureFlow(pendingCaptureMode);
            } else {
                emitAudioError("Bạn chưa cấp quyền thu âm (Microphone) cho CineFlow.");
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == MEDIA_PROJECTION_REQUEST_CODE) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                launchPlaybackCaptureService(resultCode, data);
            } else {
                emitAudioStatus("mic", "Đã bỏ qua thu âm nội bộ → Tự chuyển sang Micro (không làm dừng phim)...");
                launchMicCaptureService();
            }
        }
    }

    @Override
    public void onDestroy() {
        stopAudioCaptureService();
        MovieAudioCaptureService.setListener(null);
        translateExecutor.shutdownNow();
        if (mlkitLatin != null) { try { mlkitLatin.close(); } catch (Exception ignored) {} mlkitLatin = null; }
        if (mlkitJapanese != null) { try { mlkitJapanese.close(); } catch (Exception ignored) {} mlkitJapanese = null; }
        if (mlkitChinese != null) { try { mlkitChinese.close(); } catch (Exception ignored) {} mlkitChinese = null; }
        if (mlkitKorean != null) { try { mlkitKorean.close(); } catch (Exception ignored) {} mlkitKorean = null; }
        if (movieWebView != null) {
            try {
                movieWebView.stopLoading();
                movieWebView.destroy();
            } catch (Exception ignored) {
            }
            movieWebView = null;
        }
        ocrOverlayView = null;
        super.onDestroy();
    }
}
