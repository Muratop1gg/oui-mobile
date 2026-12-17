package io.github.muratop1gg.unifiedpush

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Builds and shows the native notification for a push body received by [OuiPushService].
 */
object Notifier {
    private const val CHANNEL_ID = "messages"
    private const val CHANNEL_NAME = "Ответы и события"
    private const val MAX_TEXT_LENGTH = 500

    private val detailsClosed =
        Regex("<details\\b[^>]*>.*?</details>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val detailsOpen =
        Regex("<details\\b.*", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val whitespace = Regex("\\s+")

    fun show(context: Context, body: String) {
        val payload = PushPayload.parse(body)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                // silently drop the notification, the user has not granted the permission
                return
            }
        }

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel =
                NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH)
            manager.createNotificationChannel(channel)
        }

        val (title, text) = resolve(payload)
        val cleaned = cleanText(text)

        // A newer reply in the same chat replaces the older one via the tag; without a
        // chatId every notification gets its own id (not a counter: Android restarts the
        // process between pushes).
        val tag = payload.chatId
        val id = if (tag != null) tag.hashCode() else (System.currentTimeMillis() and 0x7fffffff).toInt()

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_unified_push_message)
            .setContentTitle(title)
            .setContentText(cleaned)
            .setStyle(NotificationCompat.BigTextStyle().bigText(cleaned))
            .setAutoCancel(true)

        val contentIntent = buildContentIntent(context, payload, id)
        if (contentIntent != null) {
            builder.setContentIntent(contentIntent)
        }

        try {
            NotificationManagerCompat.from(context).notify(tag, id, builder.build())
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS revoked between the check and the notify: drop silently
        }
    }

    /** Map the server-provided action/event to the notification title and text. */
    private fun resolve(payload: PushPayload): Pair<String, String> {
        return when (payload.action) {
            "chat" -> (payload.title ?: "Ответ готов") to (payload.message ?: "")
            "chat_failed" -> "Ошибка в чате" to (payload.message ?: "")
            "channel" -> "#" + (payload.title ?: "") to (payload.message ?: "")
            "calendar_alert" -> (payload.title ?: "") to "Скоро начнётся"
            "test" -> "OUI Mobile" to "Уведомления работают"
            else ->
                when (payload.event) {
                    "automation.run_failed" -> "Задача завершилась с ошибкой" to (payload.message ?: "")
                    else -> (payload.title ?: "Open WebUI") to (payload.message ?: "")
                }
        }
    }

    /**
     * Remove `<details>` blocks (also an unclosed one up to the end of the text),
     * collapse whitespace and limit the length.
     */
    private fun cleanText(text: String?): String {
        if (text.isNullOrEmpty()) return ""
        var t = text
        t = detailsClosed.replace(t, "")
        t = detailsOpen.replace(t, "")
        t = whitespace.replace(t, " ").trim()
        return if (t.length > MAX_TEXT_LENGTH) t.substring(0, MAX_TEXT_LENGTH) else t
    }

    /**
     * The notification tap launches the app's launch activity with the payload extras;
     * the plugin picks them up on cold start (activity intent) or via onNewIntent.
     */
    private fun buildContentIntent(context: Context, payload: PushPayload, id: Int): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        launch
            .putExtra(UnifiedPushPlugin.EXTRA_ACTION, payload.action ?: payload.event)
            .putExtra(UnifiedPushPlugin.EXTRA_CHAT_ID, payload.chatId)
            .putExtra(UnifiedPushPlugin.EXTRA_MESSAGE, payload.message?.take(200) ?: "")
            .putExtra(UnifiedPushPlugin.EXTRA_RECEIVED_AT, System.currentTimeMillis())
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        return PendingIntent.getActivity(context, id, launch, flags)
    }
}
