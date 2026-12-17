package io.github.muratop1gg.unifiedpush

/**
 * Parsed push notification body.
 *
 * The push server cuts the message body at 4096 bytes, so the JSON object may be truncated
 * in the middle of the `message` string (possibly inside a `\uXXXX` escape) and the fields
 * following it (`title`, `url`, ...) may be missing entirely. [parse] therefore uses a small
 * tolerant scanner instead of a real JSON parser: it walks the top-level object, decodes the
 * string fields it can and keeps whatever it got before the truncation. It never throws.
 */
data class PushPayload(
    val action: String?,
    val title: String?,
    val message: String?,
    val url: String?,
    val event: String?,
    val truncated: Boolean,
) {
    /** The chat id: the path segment after `/c/` in [url], or null. Query and fragment are stripped. */
    val chatId: String?
        get() {
            val u = url ?: return null
            val clean = u.substringBefore('#').substringBefore('?')
            val marker = "/c/"
            val idx = clean.indexOf(marker)
            if (idx < 0) return null
            val segment = clean.substring(idx + marker.length).substringBefore('/')
            return segment.ifEmpty { null }
        }

    companion object {
        /**
         * Parse a push body. If the body is not a JSON object, [action] is null and
         * [message] is the whole body.
         */
        fun parse(body: String?): PushPayload {
            if (body == null) return PushPayload(null, null, null, null, null, false)
            val s = body
            val n = s.length
            var start = 0
            while (start < n && s[start].isWhitespace()) start++
            if (start >= n || s[start] != '{') {
                return PushPayload(null, null, s, null, null, false)
            }
            val fields = LinkedHashMap<String, String>()
            val truncated = scanTopLevelObject(s, start + 1, fields)
            return PushPayload(
                action = fields["action"],
                title = fields["title"],
                message = fields["message"],
                url = fields["url"],
                event = fields["event"],
                truncated = truncated,
            )
        }

        /**
         * Walk the top-level JSON object starting just after its opening brace.
         * Collects every top-level string field (in order) into [fields] and returns
         * true if the input ended before the object was closed (truncated).
         */
        private fun scanTopLevelObject(
            s: String,
            start: Int,
            fields: LinkedHashMap<String, String>,
        ): Boolean {
            val n = s.length
            var i = start
            // States: 0 = expect key, 1 = expect ':', 2 = expect value, 3 = expect ',' or '}'
            var state = 0
            var key: String? = null
            while (i < n) {
                val c = s[i]
                when (state) {
                    0 -> // expect key
                        when {
                            c == '}' -> return false
                            c == '"' -> {
                                val r = readString(s, i)
                                key = r.first
                                i = r.third
                                if (!r.second) return true
                                state = 1
                            }
                            c.isWhitespace() || c == ',' -> i++
                            else -> return true
                        }
                    1 -> // expect ':'
                        when {
                            c == ':' -> {
                                i++
                                state = 2
                            }
                            c.isWhitespace() -> i++
                            else -> return true
                        }
                    2 -> // expect value
                        when {
                            c == '"' -> {
                                val r = readString(s, i)
                                val k = key
                                if (k != null) fields[k] = r.first
                                i = r.third
                                if (!r.second) return true
                                state = 3
                            }
                            c == '{' || c == '[' -> {
                                i = skipValue(s, i)
                                if (i >= n) return true
                                state = 3
                            }
                            c.isWhitespace() -> i++
                            else -> {
                                // number / true / false / null: skip until the next delimiter
                                while (i < n && s[i] != ',' && s[i] != '}' && s[i] != ']') i++
                                if (i >= n) return true
                                state = 3
                            }
                        }
                    else -> // state 3: expect ',' or '}'
                        when {
                            c == ',' -> {
                                i++
                                state = 0
                            }
                            c == '}' -> return false
                            c.isWhitespace() -> i++
                            else -> return true
                        }
                }
            }
            return true
        }

        /**
         * Read the JSON string starting at the opening quote [start].
         * Returns Triple(decoded value, closed, next index). Decodes all JSON escapes,
         * including surrogate pairs. If the input ends inside the string (or inside an
         * escape), the value decoded so far is returned with `closed = false`.
         */
        private fun readString(s: String, start: Int): Triple<String, Boolean, Int> {
            val n = s.length
            val sb = StringBuilder()
            var i = start + 1
            while (i < n) {
                val c = s[i]
                when (c) {
                    '"' -> return Triple(sb.toString(), true, i + 1)
                    '\\' -> {
                        if (i + 1 >= n) {
                            return Triple(sb.toString(), false, n)
                        }
                        when (val e = s[i + 1]) {
                            '"', '\\', '/' -> {
                                sb.append(e)
                                i += 2
                            }
                            'b' -> {
                                sb.append('\b')
                                i += 2
                            }
                            'f' -> {
                                sb.append('\u000C')
                                i += 2
                            }
                            'n' -> {
                                sb.append('\n')
                                i += 2
                            }
                            'r' -> {
                                sb.append('\r')
                                i += 2
                            }
                            't' -> {
                                sb.append('\t')
                                i += 2
                            }
                            'u' -> {
                                if (n - i - 2 < 4) {
                                    // truncated inside the \uXXXX escape
                                    return Triple(sb.toString(), false, n)
                                }
                                val code = s.substring(i + 2, i + 6).toIntOrNull(16)
                                if (code == null) {
                                    return Triple(sb.toString(), false, n)
                                }
                                i += 6
                                if (code in 0xD800..0xDBFF && i + 6 <= n &&
                                    s[i] == '\\' && s[i + 1] == 'u'
                                ) {
                                    val low = s.substring(i + 2, i + 6).toIntOrNull(16)
                                    if (low != null && low in 0xDC00..0xDFFF) {
                                        val cp = 0x10000 + ((code - 0xD800) shl 10) + (low - 0xDC00)
                                        sb.appendCodePoint(cp)
                                        i += 6
                                        continue
                                    }
                                }
                                sb.append(code.toChar())
                            }
                            else -> return Triple(sb.toString(), false, n)
                        }
                    }
                    else -> {
                        sb.append(c)
                        i++
                    }
                }
            }
            return Triple(sb.toString(), false, n)
        }

        /**
         * Skip a nested object/array (or a bare string) starting at [start],
         * returning the index just after it, or [s]::length if the input is truncated.
         */
        private fun skipValue(s: String, start: Int): Int {
            val n = s.length
            var i = start
            var depth = 0
            while (i < n) {
                when (s[i]) {
                    '{', '[' -> {
                        depth++
                        i++
                    }
                    '}', ']' -> {
                        if (depth == 0) return i
                        depth--
                        i++
                    }
                    ',' -> {
                        if (depth == 0) return i
                        i++
                    }
                    '"' -> {
                        i++
                        var closed = false
                        while (i < n) {
                            val c = s[i]
                            if (c == '\\') {
                                i += 2
                                continue
                            }
                            if (c == '"') {
                                i++
                                closed = true
                                break
                            }
                            i++
                        }
                        if (!closed) return n
                    }
                    else -> i++
                }
            }
            return n
        }
    }
}
