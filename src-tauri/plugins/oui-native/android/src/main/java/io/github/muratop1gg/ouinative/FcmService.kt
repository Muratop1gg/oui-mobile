package io.github.muratop1gg.ouinative

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives the data messages sent by `oui-push`: `title`, `body`, `url` (page to open on
 * tap) and `tag` (a newer message with the same tag replaces the older notification).
 */
class FcmService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        // Open WebUI sends every event ("always"), because its own "away" check counts the
        // last three minutes of activity: a phone locked right after a question would get
        // nothing. Here we know whether the app is actually on screen.
        if (OuiNativePlugin.foreground) return
        val d = message.data
        Notifier.show(
            this,
            title = d["title"] ?: message.notification?.title ?: "Open WebUI",
            body = d["body"] ?: message.notification?.body ?: "",
            url = d["url"],
            tag = d["tag"],
        )
    }

    // The bridge registers the current token every time the server page loads, so a new
    // token is picked up on the next start without extra work here.
    override fun onNewToken(token: String) {}
}
