package io.github.muratop1gg.ouinative

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.io.File

/**
 * Things that reach the app outside the web page and wait there until the bridge script on
 * the server page takes them: a tapped notification (the page to open) and files to attach
 * to the chat (shared from other apps or a screenshot).
 */
object Pending {
    /** Largest file handed to the page; bigger files would not survive the IPC as base64. */
    private const val MAX_FILE_BYTES = 25L * 1024 * 1024

    private data class Item(val name: String, val mime: String, val file: File)

    private val files = mutableListOf<Item>()
    private var openUrl: String? = null
    private var text: String? = null

    @Synchronized
    fun addText(value: String) {
        text = listOfNotNull(text, value).joinToString("\n\n")
    }

    @Synchronized
    fun takeText(): String? = text.also { text = null }

    @Synchronized
    fun setOpenUrl(url: String) {
        openUrl = url
    }

    @Synchronized
    fun takeOpenUrl(): String? = openUrl.also { openUrl = null }

    /** Adds a file already written to the app cache (the screenshot). */
    @Synchronized
    fun addFile(name: String, mime: String, file: File) {
        files.add(Item(name, mime, file))
    }

    /** Copies a file shared from another app into the cache; returns false if it can't. */
    fun addUri(context: Context, uri: Uri, fallbackMime: String?): Boolean {
        return try {
            val resolver = context.contentResolver
            var name: String? = null
            var size = -1L
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { c ->
                    if (c.moveToFirst()) {
                        name = c.getString(0)
                        if (!c.isNull(1)) size = c.getLong(1)
                    }
                }
            if (size > MAX_FILE_BYTES) return false
            val mime = resolver.getType(uri) ?: fallbackMime ?: "application/octet-stream"
            val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            val fileName = name ?: ("shared-" + System.currentTimeMillis() + (ext?.let { ".$it" } ?: ""))
            val target = File(cacheDir(context), System.nanoTime().toString())
            resolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { input.copyTo(it) }
            } ?: return false
            if (target.length() > MAX_FILE_BYTES) {
                target.delete()
                return false
            }
            addFile(fileName, mime, target)
            true
        } catch (_: Exception) {
            false
        }
    }

    /** Hands all waiting files to the page (base64) and forgets them. */
    @Synchronized
    fun takeFiles(): JSArray {
        val out = JSArray()
        for (item in files) {
            try {
                val obj = JSObject()
                obj.put("name", item.name)
                obj.put("mime", item.mime)
                obj.put("data", Base64.encodeToString(item.file.readBytes(), Base64.NO_WRAP))
                out.put(obj)
            } catch (_: Exception) {
            } finally {
                item.file.delete()
            }
        }
        files.clear()
        return out
    }

    fun cacheDir(context: Context): File = File(context.cacheDir, "oui-pending").apply { mkdirs() }
}
