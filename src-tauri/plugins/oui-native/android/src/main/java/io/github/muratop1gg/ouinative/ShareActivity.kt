package io.github.muratop1gg.ouinative

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast

/**
 * Target of "Share" from other apps: keeps the files (or the text) for the chat
 * and opens the app, where the bridge attaches them to the message being written.
 */
class ShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val count = collect(intent)
        if (count == 0) {
            Toast.makeText(this, "Не удалось взять файл", Toast.LENGTH_SHORT).show()
        } else {
            Notifier.launchIntent(this, null)?.let { startActivity(it) }
        }
        finish()
    }

    @Suppress("DEPRECATION")
    private fun uris(intent: Intent): List<Uri> {
        return when (intent.action) {
            Intent.ACTION_SEND ->
                listOfNotNull(
                    if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                    else intent.getParcelableExtra(Intent.EXTRA_STREAM)
                )
            Intent.ACTION_SEND_MULTIPLE ->
                (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)) ?: emptyList()
            else -> emptyList()
        }
    }

    private fun collect(intent: Intent): Int {
        var count = 0
        for (uri in uris(intent)) {
            if (Pending.addUri(this, uri, intent.type)) count++
        }
        if (count == 0) {
            val text = intent.getStringExtra(Intent.EXTRA_TEXT)
            if (!text.isNullOrBlank()) {
                Pending.addText(text)
                count++
            }
        }
        return count
    }
}
