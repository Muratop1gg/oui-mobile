package io.github.muratop1gg.ouinative

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.util.Locale

/**
 * Android text-to-speech behind the page's `speechSynthesis` (Android WebView has none, so
 * Open WebUI's "Read aloud" and voice mode were silent). The bridge script queues
 * utterances here and polls which of them started or finished.
 */
class Speech(context: Context) {
    private val ready = mutableListOf<() -> Unit>()
    private var ok: Boolean? = null
    private val started = mutableListOf<String>()
    private val done = mutableListOf<String>()

    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        synchronized(this) {
            ok = status == TextToSpeech.SUCCESS
            ready.forEach { it() }
            ready.clear()
        }
    }

    init {
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) {
                synchronized(this@Speech) { started.add(id) }
            }

            override fun onDone(id: String) {
                synchronized(this@Speech) { done.add(id) }
            }

            override fun onStop(id: String, interrupted: Boolean) {
                synchronized(this@Speech) { done.add(id) }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(id: String) {
                synchronized(this@Speech) { done.add(id) }
            }
        })
    }

    /** Runs [block] once the engine is up; reports false if there is no engine. */
    fun whenReady(block: (Boolean) -> Unit) {
        synchronized(this) {
            val state = ok
            if (state == null) {
                ready.add { block(ok == true) }
                return
            }
            block(state)
        }
    }

    fun voices(): JSArray {
        val out = JSArray()
        val default = try {
            tts.defaultVoice?.name
        } catch (_: Exception) {
            null
        }
        val list = try {
            tts.voices?.filter { !it.isNetworkConnectionRequired }?.sortedBy { it.name }
        } catch (_: Exception) {
            null
        } ?: emptyList()
        for (v in list) {
            val o = JSObject()
            o.put("name", v.name)
            o.put("voiceURI", v.name)
            o.put("lang", v.locale.toLanguageTag())
            o.put("localService", true)
            o.put("default", v.name == default)
            out.put(o)
        }
        if (list.isEmpty()) {
            // Some engines list no voices; one entry keeps the page from waiting forever.
            val o = JSObject()
            o.put("name", "Android")
            o.put("voiceURI", "android-default")
            o.put("lang", Locale.getDefault().toLanguageTag())
            o.put("localService", true)
            o.put("default", true)
            out.put(o)
        }
        return out
    }

    fun speak(id: String, text: String, voice: String?, lang: String?, rate: Float, pitch: Float, volume: Float) {
        val chosen = try {
            tts.voices?.firstOrNull { it.name == voice }
        } catch (_: Exception) {
            null
        }
        if (chosen != null) {
            tts.voice = chosen
        } else if (!lang.isNullOrBlank()) {
            tts.language = Locale.forLanguageTag(lang)
        } else {
            // Russian or English text: let the engine guess from the letters.
            tts.language = if (text.any { it in 'а'..'я' || it in 'А'..'Я' }) Locale.forLanguageTag("ru") else Locale.getDefault()
        }
        tts.setSpeechRate(rate.coerceIn(0.1f, 4f))
        tts.setPitch(pitch.coerceIn(0.1f, 2f))
        val params = Bundle()
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume.coerceIn(0f, 1f))
        // Long answers: the engine has a length limit per utterance.
        val max = TextToSpeech.getMaxSpeechInputLength() - 1
        val chunks = if (text.length <= max) listOf(text) else text.chunked(max)
        chunks.forEachIndexed { i, chunk ->
            val last = i == chunks.lastIndex
            // Only the last chunk carries the page's id, so "done" means the whole text.
            val uid = if (last) id else "$id#$i"
            tts.speak(chunk, TextToSpeech.QUEUE_ADD, params, uid)
        }
    }

    fun stop() {
        tts.stop()
    }

    /** Ids that started / finished since the last poll; `speaking` for the page's state. */
    fun poll(): JSObject {
        val o = JSObject()
        synchronized(this) {
            o.put("started", JSArray(started.filter { !it.contains('#') || it.endsWith("#0") }.map { it.substringBefore('#') }))
            o.put("done", JSArray(done.filter { !it.contains('#') }))
            started.clear()
            done.clear()
        }
        o.put("speaking", tts.isSpeaking)
        return o
    }

    fun shutdown() {
        tts.shutdown()
    }
}
