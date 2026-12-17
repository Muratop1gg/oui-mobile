package io.github.muratop1gg.unifiedpush

import app.tauri.plugin.JSObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import java.nio.charset.StandardCharsets

/**
 * Receives the UnifiedPush events from the distributors (declared in AndroidManifest.xml
 * with the action `org.unifiedpush.android.connector.PUSH_EVENT`, not exported).
 *
 * State changes are persisted through [PushStore] and surfaced to JavaScript by firing the
 * `state` plugin event on the live plugin instance (if the webview is up).
 */
class OuiPushService : PushService() {

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        PushStore.setEndpoint(this, endpoint.url)
        PushStore.setError(this, null)
        triggerState()
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        PushStore.setError(this, reason.name)
        triggerState()
    }

    override fun onUnregistered(instance: String) {
        PushStore.setEndpoint(this, null)
        triggerState()
    }

    override fun onMessage(message: PushMessage, instance: String) {
        // Our server posts plain JSON; message.decrypted is false for it, show it anyway.
        val body = String(message.content, StandardCharsets.UTF_8)
        Notifier.show(this, body)
    }

    private fun triggerState() {
        UnifiedPushPlugin.instance?.trigger("state", JSObject())
    }
}
