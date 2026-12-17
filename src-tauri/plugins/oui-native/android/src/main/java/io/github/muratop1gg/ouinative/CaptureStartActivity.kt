package io.github.muratop1gg.ouinative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.widget.Toast

/**
 * Asks Android for screen capture and starts [CaptureService]. Opened from the app shortcut
 * "Снимок экрана в чат" (long press on the app icon) or from the page (`capture_screen`).
 */
class CaptureStartActivity : Activity() {
    companion object {
        private const val REQUEST = 1
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        CaptureService.instance?.stopSelf()
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        @Suppress("DEPRECATION")
        startActivityForResult(manager.createScreenCaptureIntent(), REQUEST)
    }

    @Deprecated("Activity result API is not available on a plain Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST && resultCode == RESULT_OK && data != null) {
            CaptureService.start(this, resultCode, data)
            Toast.makeText(this, "Откройте нужный экран и нажмите «Снимок» в уведомлении", Toast.LENGTH_LONG).show()
            // Back to the home screen, so the user can go to what they want to send.
            startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        finish()
    }
}
