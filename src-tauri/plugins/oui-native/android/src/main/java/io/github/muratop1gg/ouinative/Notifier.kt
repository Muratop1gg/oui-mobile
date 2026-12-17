package io.github.muratop1gg.ouinative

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

object Notifier {
    const val CHANNEL_MESSAGES = "messages"
    const val CHANNEL_CAPTURE = "capture"
    const val EXTRA_OPEN_URL = "io.github.muratop1gg.ouinative.OPEN_URL"
    /** Pseudo-URL: the bridge goes back to the start page to pick another server. */
    const val CHANGE_SERVER = "oui:change-server"
    private const val MAX_TEXT = 500

    private val details =
        Regex("<details\\b[^>]*>.*?(</details>|$)", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val whitespace = Regex("\\s+")

    fun channels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val m = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        m.createNotificationChannel(
            NotificationChannel(CHANNEL_MESSAGES, "Ответы и события", NotificationManager.IMPORTANCE_HIGH)
        )
        m.createNotificationChannel(
            NotificationChannel(CHANNEL_CAPTURE, "Снимок экрана", NotificationManager.IMPORTANCE_LOW)
        )
    }

    fun canNotify(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    /** Opens the app; with [url], the bridge then shows that page of the server. */
    fun launchIntent(context: Context, url: String?): Intent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (url != null) launch.putExtra(EXTRA_OPEN_URL, url)
        return launch
    }

    fun show(context: Context, title: String, body: String, url: String?, tag: String?) {
        if (!canNotify(context)) return
        channels(context)
        val text = whitespace.replace(details.replace(body, ""), " ").trim().take(MAX_TEXT)
        val id = tag?.hashCode() ?: (System.currentTimeMillis() and 0x7fffffff).toInt()
        val builder = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_oui_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
        launchIntent(context, url)?.let {
            builder.setContentIntent(
                PendingIntent.getActivity(
                    context, id, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )
            )
        }
        try {
            NotificationManagerCompat.from(context).notify(tag, id, builder.build())
        } catch (_: SecurityException) {
        }
    }
}
