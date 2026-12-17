package io.github.muratop1gg.ouinative

import android.app.Activity
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.io.File

/**
 * Screen capture for the chat. After the user allows it, the service keeps the screen
 * mirrored into an [ImageReader] and shows a notification with "Снимок". The user goes to
 * the app or screen they want to send and taps it: [CaptureActivity] takes one frame,
 * the capture stops and the app opens with the picture attached.
 */
class CaptureService : Service() {
    companion object {
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_DATA = "data"
        const val ACTION_STOP = "io.github.muratop1gg.ouinative.STOP_CAPTURE"
        private const val NOTIFICATION_ID = 0x0c47

        @Volatile
        var instance: CaptureService? = null
            private set

        fun start(context: Context, resultCode: Int, data: Intent) {
            val i = Intent(context, CaptureService::class.java)
                .putExtra(EXTRA_RESULT_CODE, resultCode)
                .putExtra(EXTRA_DATA, data)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
        }
    }

    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var width = 0
    private var height = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        Notifier.channels(this)
        // Android 14+: the foreground service has to run before the projection is taken.
        ServiceCompat.startForeground(
            this, NOTIFICATION_ID, notification(),
            if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0
        )
        val code = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        @Suppress("DEPRECATION")
        val data: Intent? = if (Build.VERSION.SDK_INT >= 33) intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        else intent?.getParcelableExtra(EXTRA_DATA)
        if (code != Activity.RESULT_OK || data == null || projection != null) {
            if (projection == null) stopSelf()
            return START_NOT_STICKY
        }
        try {
            startProjection(code, data)
            instance = this
        } catch (_: Exception) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun startProjection(code: Int, data: Intent) {
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val p = manager.getMediaProjection(code, data) ?: throw IllegalStateException("no projection")
        projection = p
        val handler = Handler(Looper.getMainLooper())
        p.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stopSelf()
            }
        }, handler)
        val metrics = resources.displayMetrics
        width = metrics.widthPixels
        height = metrics.heightPixels
        val r = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader = r
        display = p.createVirtualDisplay(
            "oui-capture", width, height, metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, handler
        )
    }

    private fun notification() = NotificationCompat.Builder(this, Notifier.CHANNEL_CAPTURE)
        .setSmallIcon(R.drawable.ic_oui_notification)
        .setContentTitle("Снимок экрана для чата")
        .setContentText("Откройте нужный экран и нажмите «Снимок»")
        .setOngoing(true)
        .setContentIntent(captureIntent())
        .addAction(0, "Снимок", captureIntent())
        .addAction(
            0, "Отмена",
            PendingIntent.getService(
                this, 2, Intent(this, CaptureService::class.java).setAction(ACTION_STOP),
                PendingIntent.FLAG_IMMUTABLE
            )
        )
        .build()

    // An activity (not a broadcast) so that the notification shade closes before the frame.
    private fun captureIntent() = PendingIntent.getActivity(
        this, 1,
        Intent(this, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    /** Takes the latest frame as a PNG in the cache; null if there is none yet. */
    fun grab(): File? {
        val image = reader?.acquireLatestImage() ?: return null
        try {
            val plane = image.planes[0]
            val rowPadding = plane.rowStride - plane.pixelStride * width
            val padded = Bitmap.createBitmap(width + rowPadding / plane.pixelStride, height, Bitmap.Config.ARGB_8888)
            padded.copyPixelsFromBuffer(plane.buffer)
            val bitmap = Bitmap.createBitmap(padded, 0, 0, width, height)
            val file = File(Pending.cacheDir(this), "screenshot-" + System.currentTimeMillis() + ".png")
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            return file
        } finally {
            image.close()
        }
    }

    override fun onDestroy() {
        instance = null
        display?.release()
        reader?.close()
        projection?.stop()
        projection = null
        super.onDestroy()
    }
}
