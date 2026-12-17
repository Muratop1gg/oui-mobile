package io.github.muratop1gg.ouinative

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Toast

/**
 * Invisible activity started from the capture notification. Waits for the notification
 * shade to close, takes the frame, stops the capture and opens the app with the picture.
 */
class CaptureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Handler(Looper.getMainLooper()).postDelayed({ capture() }, 700)
    }

    private fun capture() {
        val service = CaptureService.instance
        val file = try {
            service?.grab()
        } catch (_: Exception) {
            null
        }
        service?.stopSelf()
        if (file == null) {
            Toast.makeText(this, "Не удалось сделать снимок", Toast.LENGTH_SHORT).show()
        } else {
            Pending.addFile(file.name, "image/png", file)
            Notifier.launchIntent(this, null)?.let { startActivity(it) }
        }
        finish()
        overridePendingTransition(0, 0)
    }
}
