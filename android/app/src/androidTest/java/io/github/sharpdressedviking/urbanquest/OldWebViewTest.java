package io.github.sharpdressedviking.urbanquest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.content.pm.PackageInfo;
import android.os.Build;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumented test for DES-72 "WebView vecchio" row on API 29 emulator (WebView < 87).
 */
@RunWith(AndroidJUnit4.class)
public class OldWebViewTest {

    private static final String EXPECTED_IT =
        "Il gioco non può partire. L'app di Android che lo mostra è troppo vecchia. Apri il Play Store, cerca Android System WebView e tocca Aggiorna. Poi riapri Urban Quest. La tua partita non è stata toccata.";
    private static final String EXPECTED_EN =
        "The game can't start. The Android app that displays it is too old. Open the Play Store, search for Android System WebView and tap Update. Then open Urban Quest again. Your saved game has not been touched.";

    private static int parseMajorVersion(String versionName) {
        if (versionName == null || versionName.isEmpty()) {
            return -1;
        }
        int dot = versionName.indexOf('.');
        String majorPart = dot >= 0 ? versionName.substring(0, dot) : versionName;
        try {
            return Integer.parseInt(majorPart.trim());
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static String evalJs(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>(null);
        CountDownLatch latch = new CountDownLatch(1);
        scenario.onActivity(activity -> {
            WebView webView = activity.getBridge().getWebView();
            webView.evaluateJavascript(script, value -> {
                result.set(value);
                latch.countDown();
            });
        });
        assertTrue("Timed out waiting for WebView evaluateJavascript", latch.await(10, TimeUnit.SECONDS));
        return result.get();
    }

    @Test
    public void oldWebViewShowsBothDes85TextsAndDoesNotCreateSave() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);

        PackageInfo webViewPkg = WebView.getCurrentWebViewPackage();
        assertNotNull("WebView package info must be available on API 29", webViewPkg);
        int major = parseMajorVersion(webViewPkg.versionName);
        assertTrue(
            "Image WebView must be < 87 to validate DES-85, found: " + webViewPkg.versionName,
            major > 0 && major < 87
        );

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            long deadline = System.currentTimeMillis() + 30_000L;
            String lastSnapshot = "";
            boolean matched = false;

            while (System.currentTimeMillis() < deadline) {
                String js =
                    "(function(){" +
                    "var el=document.getElementById('old-webview');" +
                    "if(!el) return JSON.stringify({found:false});" +
                    "var st=window.getComputedStyle(el);" +
                    "var ps=el.querySelectorAll('p');" +
                    "var it=ps[0]?(ps[0].textContent||'').replace(/\\s+/g,' ').trim():'';" +
                    "var en=ps[1]?(ps[1].textContent||'').replace(/\\s+/g,' ').trim():'';" +
                    "var save=window.localStorage.getItem('urbanrpg.save');" +
                    "return JSON.stringify({found:true,hidden:el.hasAttribute('hidden'),display:st.display,it:it,en:en,hasSave:save!==null});" +
                    "})()";
                String raw = evalJs(scenario, js);
                lastSnapshot = raw == null ? "null" : raw;
                if (raw != null && raw.startsWith("\"") && raw.endsWith("\"")) {
                    // Decode JSON string literal returned by evaluateJavascript
                    org.json.JSONObject obj = new org.json.JSONObject(new org.json.JSONTokener(raw).nextValue().toString());
                    if (
                        obj.optBoolean("found") &&
                        !obj.optBoolean("hidden") &&
                        !"none".equals(obj.optString("display")) &&
                        EXPECTED_IT.equals(obj.optString("it")) &&
                        EXPECTED_EN.equals(obj.optString("en"))
                    ) {
                        assertEquals("urbanrpg.save must not exist on old WebView", false, obj.optBoolean("hasSave"));
                        matched = true;
                        break;
                    }
                }
                Thread.sleep(250);
            }

            assertTrue("Expected DES-85 old-webview page within 30s, last snapshot: " + lastSnapshot, matched);
        }
    }
}
