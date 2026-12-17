package io.github.muratop1gg.ouinative

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.webkit.WebView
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
    }

    override fun load(webView: WebView) {
        super.load(webView)
        // Voice mode plays the answer without a tap on the page.
        webView.settings.mediaPlaybackRequiresUserGesture = false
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
                    .setIcon(IconCompat.createWithResource(activity, R.drawable.ic_oui_notification))
                    .setIntent(change)
                    .build()
            )
        } catch (_: Exception) {
        }
    }
}
