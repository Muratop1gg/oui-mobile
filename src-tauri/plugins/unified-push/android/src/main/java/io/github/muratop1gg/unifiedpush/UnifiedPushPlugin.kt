package io.github.muratop1gg.unifiedpush

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import org.unifiedpush.android.connector.UnifiedPush

@InvokeArg
class RegisterArgs {
    lateinit var distributor: String
}

/** A notification tapped by the user, waiting to be taken by JS (one-shot). */
data class OpenedNotification(
    val action: String?,
    val chatId: String?,
    val message: String?,
    val receivedAt: Long,
)

/**
 * The plugin. JS commands map to the methods annotated with @Command below: the Rust core
 * converts the snake_case command name from JS to lowerCamelCase before dispatching here,
 * e.g. `get_state` -> [getState], `take_opened_notification` -> [takeOpenedNotification].
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = UnifiedPushPlugin.NOTIFICATIONS)]
)
class UnifiedPushPlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        const val NOTIFICATIONS = "notifications"
        const val EXTRA_ACTION = "action"
        const val EXTRA_CHAT_ID = "chatId"
        const val EXTRA_MESSAGE = "message"
        const val EXTRA_RECEIVED_AT = "receivedAt"

        /** The live plugin instance, so [OuiPushService] can trigger events on it. */
        @Volatile
        var instance: UnifiedPushPlugin? = null

        /** The notification tapped by the user, not yet taken by JS. */
        @Volatile
        private var pendingOpened: OpenedNotification? = null

        private fun takePendingOpened(): OpenedNotification? {
            synchronized(this) {
                val opened = pendingOpened
                pendingOpened = null
                return opened
            }
        }

        private fun setPendingOpened(opened: OpenedNotification) {
            synchronized(this) {
                pendingOpened = opened
            }
        }
    }

    override fun load(webView: WebView) {
        super.load(webView)
        instance = this
        // Cold start: the notification tap launched the activity with the payload extras.
        consumeOpenedIntent(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // The app was already running: the notification tap reused the activity.
        consumeOpenedIntent(intent)
    }

    override fun onDestroy(activity: AppCompatActivity) {
        if (instance === this) {
            instance = null
        }
        super.onDestroy(activity)
    }

    /**
     * Read the notification tap extras from [intent] and remove them, so an activity
     * recreation does not reopen the same notification. Fires the `opened` plugin event
     * (JS should then call `take_opened_notification`).
     */
    private fun consumeOpenedIntent(intent: Intent?) {
        if (intent == null) return
        if (!intent.hasExtra(EXTRA_RECEIVED_AT)) return
        val action = intent.getStringExtra(EXTRA_ACTION)
        val chatId = intent.getStringExtra(EXTRA_CHAT_ID)
        val message = intent.getStringExtra(EXTRA_MESSAGE)
        val receivedAt = intent.getLongExtra(EXTRA_RECEIVED_AT, 0L)
        // Remove the extras: on configuration change the activity is recreated with the
        // same intent, and we must not surface the notification again.
        intent.removeExtra(EXTRA_ACTION)
        intent.removeExtra(EXTRA_CHAT_ID)
        intent.removeExtra(EXTRA_MESSAGE)
        intent.removeExtra(EXTRA_RECEIVED_AT)
        setPendingOpened(OpenedNotification(action, chatId, message, receivedAt))
        trigger("opened", JSObject())
    }

    /**
     * `get_state` -> resolves `{ distributors: [{ id, name }], distributor, endpoint, error }`.
     * Our own package is excluded from the distributors.
     */
    @Command
    fun getState(invoke: Invoke) {
        try {
            val pm = activity.packageManager
            val ownPackage = activity.packageName
            val distributors = JSArray()
            for (pkg in UnifiedPush.getDistributors(activity)) {
                if (pkg == ownPackage) continue
                val item = JSObject()
                item.put("id", pkg)
                val label = try {
                    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                } catch (_: Exception) {
                    pkg
                }
                item.put("name", label)
                distributors.put(item)
            }
            val result = JSObject()
            result.put("distributors", distributors)
            // Null when the distributor was uninstalled: its endpoint is dead then.
            val saved = UnifiedPush.getSavedDistributor(activity)
            val endpoint = if (saved == null) null else PushStore.endpoint(activity)
            result.put("distributor", saved ?: JSONObject.NULL)
            result.put("endpoint", endpoint ?: JSONObject.NULL)
            result.put("error", PushStore.error(activity) ?: JSONObject.NULL)
            invoke.resolve(result)
        } catch (ex: Exception) {
            invoke.reject(ex.message)
        }
    }

    /**
     * `register` with `{ distributor: "<package>" }`: save the distributor and request a
     * new registration. Resolves immediately; the endpoint arrives later through
     * [OuiPushService.onNewEndpoint].
     */
    @Command
    fun register(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(RegisterArgs::class.java)
            PushStore.setError(activity, null)
            val saved = UnifiedPush.getSavedDistributor(activity)
            if (saved != null && saved != args.distributor) {
                // The endpoint belonged to the previous distributor: drop it.
                PushStore.setEndpoint(activity, null)
            }
            UnifiedPush.saveDistributor(activity, args.distributor)
            UnifiedPush.register(activity, messageForDistributor = "OUI Mobile")
            invoke.resolve()
        } catch (ex: Exception) {
            invoke.reject(ex.message)
        }
    }

    /** `unregister`: ask the distributor to drop our registration and clear the local state. */
    @Command
    fun unregister(invoke: Invoke) {
        try {
            UnifiedPush.unregister(activity)
            PushStore.setEndpoint(activity, null)
            PushStore.setError(activity, null)
            invoke.resolve()
        } catch (ex: Exception) {
            invoke.reject(ex.message)
        }
    }

    /**
     * `take_opened_notification`: resolves `{ notification }` with the notification the user
     * tapped (`{ action, chatId, message, receivedAt }`) and forgets it, or with null.
     */
    @Command
    fun takeOpenedNotification(invoke: Invoke) {
        val opened = takePendingOpened()
        val result = JSObject()
        if (opened == null) {
            result.put("notification", JSONObject.NULL)
        } else {
            val notification = JSObject()
            notification.put("action", opened.action ?: JSONObject.NULL)
            notification.put("chatId", opened.chatId ?: JSONObject.NULL)
            notification.put("message", opened.message ?: JSONObject.NULL)
            notification.put("receivedAt", opened.receivedAt)
            result.put("notification", notification)
        }
        invoke.resolve(result)
    }

    /** POST_NOTIFICATIONS exists since Android 13; before that only the system switch counts. */
    @Command
    override fun checkPermissions(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            super.checkPermissions(invoke)
        } else {
            resolvePermission(invoke)
        }
    }

    @Command
    override fun requestPermissions(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAlias(NOTIFICATIONS, invoke, "permissionsCallback")
        } else {
            resolvePermission(invoke)
        }
    }

    @PermissionCallback
    private fun permissionsCallback(invoke: Invoke) = resolvePermission(invoke)

    private fun resolvePermission(invoke: Invoke) {
        val enabled = NotificationManagerCompat.from(activity).areNotificationsEnabled()
        val result = JSObject()
        result.put(NOTIFICATIONS, if (enabled) "granted" else "denied")
        invoke.resolve(result)
    }
}
