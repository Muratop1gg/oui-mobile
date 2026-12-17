package io.github.muratop1gg.ouinative

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.plugin.JSArray
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.firebase.messaging.FirebaseMessaging

@InvokeArg
class FirebaseArgs {
    lateinit var projectId: String
    lateinit var apiKey: String
    lateinit var senderId: String
    /** Firebase app id for each Android package registered in the project. */
    lateinit var apps: Map<String, String>
}

@InvokeArg
class BarsArgs {
    var color: String = "#ffffff"
    var dark: Boolean = false
}

@InvokeArg
class SpeakArgs {
    lateinit var id: String
    lateinit var text: String
    var voice: String? = null
    var lang: String? = null
    var rate: Float = 1f
    var pitch: Float = 1f
    var volume: Float = 1f
}

@InvokeArg
class InitPushArgs {
    lateinit var firebase: FirebaseArgs
}

/**
 * Kotlin side of the `oui-native` plugin. Commands come from `bridge.js` on the server page;
 * snake_case names from JS arrive here in lowerCamelCase (`init_push` -> [initPush]).
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")]
)
class OuiNativePlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        /** The app is on screen: the user sees the answer, so no notification for it. */
        @Volatile
        var foreground = false

        /** No answer from the server page by then: show the start page (offline). */
        private const val PAGE_TIMEOUT_MS = 15_000L
        private const val START_PAGE_OFFLINE = "http://tauri.localhost/?offline=1"
    }

    private var webView: WebView? = null
    private var speech: Speech? = null
    @Volatile
    private var pageReady = false

    override fun load(webView: WebView) {
        super.load(webView)
        this.webView = webView
        // Voice mode plays the answer without a tap on the page.
        webView.settings.mediaPlaybackRequiresUserGesture = false
        keepOutOfSystemBars()
        watchFirstPage(webView)
        Notifier.channels(activity)
        foreground = true
        addShortcut()
        consume(activity.intent)
    }

    override fun onResume() {
        foreground = true
    }

    override fun onPause() {
        foreground = false
    }

    override fun onDestroy() {
        speech?.shutdown()
        speech = null
    }

    /**
     * The app draws edge to edge; Open WebUI's header would sit under the status bar and the
     * composer under the keyboard. Pad the content by the bars, the cutout and the keyboard.
     */
    private fun keepOutOfSystemBars() {
        val root = activity.findViewById<View>(android.R.id.content) ?: return
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(root)
    }

    /**
     * The app opens the saved server directly. If it doesn't answer (offline, server down),
     * the WebView would show its own error page with no way out: go to the start page.
     */
    private fun watchFirstPage(webView: WebView) {
        val first = webView.url ?: ""
        if (first.startsWith("http://tauri.localhost") || first.startsWith("tauri:")) return
        webView.postDelayed({
            if (!pageReady && (webView.url ?: "").let { !it.startsWith("http://tauri.localhost") }) {
                webView.loadUrl(START_PAGE_OFFLINE)
            }
        }, PAGE_TIMEOUT_MS)
    }

    /** The bridge runs on a page of the server: the server answered. */
    @Command
    fun pageReady(invoke: Invoke) {
        pageReady = true
        invoke.resolve()
    }

    /** Colors the system bars like the page (light or dark theme of Open WebUI). */
    @Command
    fun setBars(invoke: Invoke) {
        val args = invoke.parseArgs(BarsArgs::class.java)
        val color = try {
            Color.parseColor(args.color)
        } catch (_: Exception) {
            invoke.reject("bad color")
            return
        }
        activity.runOnUiThread {
            activity.window.decorView.setBackgroundColor(color)
            activity.findViewById<View>(android.R.id.content)?.setBackgroundColor(color)
            val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
            controller.isAppearanceLightStatusBars = !args.dark
            controller.isAppearanceLightNavigationBars = !args.dark
        }
        invoke.resolve()
    }

    private fun speech(): Speech = speech ?: Speech(activity).also { speech = it }

    @Command
    fun ttsVoices(invoke: Invoke) {
        val s = speech()
        s.whenReady { ok ->
            val ret = JSObject()
            ret.put("available", ok)
            ret.put("voices", if (ok) s.voices() else JSArray())
            invoke.resolve(ret)
        }
    }

    @Command
    fun ttsSpeak(invoke: Invoke) {
        val a = invoke.parseArgs(SpeakArgs::class.java)
        val s = speech()
        s.whenReady { ok ->
            if (!ok) {
                invoke.reject("Нет движка синтеза речи на телефоне")
            } else {
                s.speak(a.id, a.text, a.voice, a.lang, a.rate, a.pitch, a.volume)
                invoke.resolve()
            }
        }
    }

    @Command
    fun ttsStop(invoke: Invoke) {
        speech?.stop()
        invoke.resolve()
    }

    @Command
    fun ttsPoll(invoke: Invoke) {
        val s = speech
        if (s == null) {
            val ret = JSObject()
            ret.put("started", JSArray())
            ret.put("done", JSArray())
            ret.put("speaking", false)
            invoke.resolve(ret)
        } else {
            invoke.resolve(s.poll())
        }
    }

    override fun onNewIntent(intent: Intent) {
        consume(intent)
    }

    private fun consume(intent: Intent?) {
        val url = intent?.getStringExtra(Notifier.EXTRA_OPEN_URL) ?: return
        intent.removeExtra(Notifier.EXTRA_OPEN_URL)
        Pending.setOpenUrl(url)
    }

    /** Sets up Firebase with the project from `oui-push` and returns the FCM token. */
    @Command
    fun initPush(invoke: Invoke) {
        val args = invoke.parseArgs(InitPushArgs::class.java)
        val f = args.firebase
        val appId = f.apps[activity.packageName]
        if (appId == null) {
            invoke.reject("В проекте Firebase нет Android-приложения " + activity.packageName)
            return
        }
        try {
            FirebaseBoot.ensure(activity, FirebaseBoot.Options(f.projectId, appId, f.apiKey, f.senderId))
        } catch (e: Exception) {
            invoke.reject("Firebase: " + e.message)
            return
        }
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful && task.result != null) {
                val ret = JSObject()
                ret.put("token", task.result)
                ret.put("notifications", Notifier.canNotify(activity))
                invoke.resolve(ret)
            } else {
                invoke.reject("FCM: " + (task.exception?.message ?: "нет токена"))
            }
        }
    }

    /** The server page to open because the user tapped a notification (once). */
    @Command
    fun takeOpenedNotification(invoke: Invoke) {
        val ret = JSObject()
        ret.put("url", Pending.takeOpenUrl())
        invoke.resolve(ret)
    }

    /** Files waiting for the chat: shared from other apps or a screenshot (once). */
    @Command
    fun takeSharedFiles(invoke: Invoke) {
        val ret = JSObject()
        ret.put("files", Pending.takeFiles())
        ret.put("text", Pending.takeText())
        invoke.resolve(ret)
    }

    /** Starts the screenshot flow (permission, then the capture notification). */
    @Command
    fun captureScreen(invoke: Invoke) {
        activity.startActivity(Intent(activity, CaptureStartActivity::class.java))
        invoke.resolve()
    }

    /** Long press on the app icon: "Снимок экрана в чат" and "Сменить сервер". */
    private fun addShortcut() {
        try {
            val intent = Intent(activity, CaptureStartActivity::class.java).setAction(Intent.ACTION_VIEW)
            val shortcut = ShortcutInfoCompat.Builder(activity, "capture")
                .setShortLabel("Снимок в чат")
                .setLongLabel("Снимок экрана в чат")
                .setIcon(IconCompat.createWithResource(activity, R.drawable.ic_oui_capture))
                .setIntent(intent)
                .build()
            ShortcutManagerCompat.pushDynamicShortcut(activity, shortcut)
            val change = Notifier.launchIntent(activity, Notifier.CHANGE_SERVER) ?: return
            change.action = Intent.ACTION_VIEW
            ShortcutManagerCompat.pushDynamicShortcut(
                activity,
                ShortcutInfoCompat.Builder(activity, "server")
                    .setShortLabel("Сменить сервер")
                    .setIcon(IconCompat.createWithResource(activity, R.drawable.ic_oui_server))
                    .setIntent(change)
                    .build()
            )
        } catch (_: Exception) {
        }
    }
}
