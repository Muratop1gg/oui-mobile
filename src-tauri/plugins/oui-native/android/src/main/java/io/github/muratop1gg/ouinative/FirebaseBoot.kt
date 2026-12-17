package io.github.muratop1gg.ouinative

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

/**
 * Firebase without google-services.json: the project settings come from the user's own
 * `oui-push` service at runtime, so one APK works with anybody's Firebase project. They are
 * kept in preferences, because Android may start the process just to deliver a push.
 */
object FirebaseBoot {
    private const val PREFS = "oui_native_firebase"

    data class Options(val projectId: String, val applicationId: String, val apiKey: String, val senderId: String)

    fun save(context: Context, o: Options) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("projectId", o.projectId)
            .putString("applicationId", o.applicationId)
            .putString("apiKey", o.apiKey)
            .putString("senderId", o.senderId)
            .apply()
    }

    private fun load(context: Context): Options? {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return Options(
            p.getString("projectId", null) ?: return null,
            p.getString("applicationId", null) ?: return null,
            p.getString("apiKey", null) ?: return null,
            p.getString("senderId", null) ?: return null,
        )
    }

    /**
     * Makes sure the default FirebaseApp exists with [wanted] (or the saved options).
     * Returns false when there is nothing to init with. If the project changed, the app
     * has to restart before it takes effect: Firebase can't swap the default app.
     */
    @Synchronized
    fun ensure(context: Context, wanted: Options? = null): Boolean {
        val ctx = context.applicationContext
        if (wanted != null) save(ctx, wanted)
        if (FirebaseApp.getApps(ctx).isNotEmpty()) return true
        val o = wanted ?: load(ctx) ?: return false
        val options = FirebaseOptions.Builder()
            .setProjectId(o.projectId)
            .setApplicationId(o.applicationId)
            .setApiKey(o.apiKey)
            .setGcmSenderId(o.senderId)
            .build()
        FirebaseApp.initializeApp(ctx, options)
        return true
    }
}

/** Runs [FirebaseBoot.ensure] when the process starts, before a push is delivered. */
class FirebaseBootProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        context?.let {
            try {
                FirebaseBoot.ensure(it)
            } catch (_: Exception) {
            }
        }
        return false
    }

    override fun query(u: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?): Int = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?): Int = 0
}
