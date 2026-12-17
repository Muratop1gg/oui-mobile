package io.github.muratop1gg.unifiedpush

import android.content.Context

/**
 * Small persistence layer for the UnifiedPush state visible to the JavaScript side:
 * the last endpoint delivered by the distributor and the name of the last
 * registration failure reason (see [org.unifiedpush.android.connector.FailedReason]).
 */
object PushStore {
    private const val PREFS_NAME = "unified_push"
    private const val KEY_ENDPOINT = "endpoint"
    private const val KEY_ERROR = "error"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun endpoint(context: Context): String? =
        prefs(context).getString(KEY_ENDPOINT, null)

    fun setEndpoint(context: Context, endpoint: String?) {
        val editor = prefs(context).edit()
        if (endpoint == null) {
            editor.remove(KEY_ENDPOINT)
        } else {
            editor.putString(KEY_ENDPOINT, endpoint)
        }
        editor.apply()
    }

    fun error(context: Context): String? =
        prefs(context).getString(KEY_ERROR, null)

    fun setError(context: Context, error: String?) {
        val editor = prefs(context).edit()
        if (error == null) {
            editor.remove(KEY_ERROR)
        } else {
            editor.putString(KEY_ERROR, error)
        }
        editor.apply()
    }
}
