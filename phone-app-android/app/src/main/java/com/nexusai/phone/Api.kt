package com.nexusai.phone

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

class ApiException(val status: Int, message: String) : Exception(message)

class Prefs(ctx: Context) {
    private val sp = ctx.getSharedPreferences("nexus-phone", Context.MODE_PRIVATE)
    var baseUrl: String
        get() = sp.getString("baseUrl", "") ?: ""
        set(v) { sp.edit().putString("baseUrl", v).apply() }
    var token: String
        get() = sp.getString("token", "") ?: ""
        set(v) { sp.edit().putString("token", v).apply() }
    var deviceId: String
        get() = sp.getString("deviceId", "") ?: ""
        set(v) { sp.edit().putString("deviceId", v).apply() }
    var deviceName: String
        get() = sp.getString("deviceName", "") ?: ""
        set(v) { sp.edit().putString("deviceName", v).apply() }

    fun clearSession() {
        sp.edit().remove("token").remove("deviceId").apply()
    }
}

/** Нормализация адреса сервера: принимаем и «http://192.168.1.5:47831», и полную ссылку с QR (?code=…). */
fun normalizeBaseUrl(raw: String): String {
    var s = raw.trim()
    val q = s.indexOf('?')
    if (q >= 0) s = s.substring(0, q)
    if (s.endsWith("/")) s = s.dropLast(1)
    if (s.endsWith("/index.html")) s = s.removeSuffix("/index.html")
    return s
}

object Api {
    private fun open(base: String, path: String, token: String, method: String, json: JSONObject?): HttpURLConnection {
        val conn = URL(base + path).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 15_000
        conn.readTimeout = 120_000
        conn.setRequestProperty("Accept", "application/json")
        if (token.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
        if (json != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.outputStream.use { it.write(json.toString().toByteArray(Charsets.UTF_8)) }
        }
        return conn
    }

    private fun readBody(conn: HttpURLConnection): String {
        val stream = if (conn.responseCode >= 400) conn.errorStream else conn.inputStream
        return stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
    }

    private fun errorTextFrom(body: String, fallback: String): String {
        return try {
            val j = JSONObject(body)
            j.optString("errorText").ifEmpty { j.optString("error").ifEmpty { fallback } }
        } catch (e: Exception) { fallback }
    }

    fun pair(prefs: Prefs, code: String, deviceName: String, platform: String) {
        val body = JSONObject().put("code", code).put("deviceName", deviceName).put("platform", platform)
        val conn = open(prefs.baseUrl, "/api/pair", "", "POST", body)
        val text = readBody(conn)
        if (conn.responseCode !in 200..299) throw ApiException(conn.responseCode, errorTextFrom(text, "Неверный код"))
        val j = JSONObject(text)
        prefs.token = j.optString("token")
        prefs.deviceId = j.optString("deviceId")
        if (prefs.token.isEmpty()) throw ApiException(401, "Компьютер не дал ключ подключения")
    }

    fun me(prefs: Prefs): Boolean {
        return try {
            val conn = open(prefs.baseUrl, "/api/me", prefs.token, "GET", null)
            readBody(conn)
            conn.responseCode in 200..299
        } catch (e: Exception) { false }
    }

    fun chats(prefs: Prefs): JSONArray {
        val conn = open(prefs.baseUrl, "/api/chats", prefs.token, "GET", null)
        val text = readBody(conn)
        if (conn.responseCode !in 200..299) throw ApiException(conn.responseCode, errorTextFrom(text, "Не удалось загрузить чаты"))
        return JSONObject(text).optJSONArray("chats") ?: JSONArray()
    }

    fun createChat(prefs: Prefs): String {
        val conn = open(prefs.baseUrl, "/api/chats", prefs.token, "POST", JSONObject())
        val text = readBody(conn)
        if (conn.responseCode !in 200..299) throw ApiException(conn.responseCode, errorTextFrom(text, "Не удалось создать чат"))
        return JSONObject(text).optString("id")
    }

    fun chatMessages(prefs: Prefs, chatId: String): JSONArray {
        val conn = open(prefs.baseUrl, "/api/chats/$chatId", prefs.token, "GET", null)
        val text = readBody(conn)
        if (conn.responseCode !in 200..299) throw ApiException(conn.responseCode, errorTextFrom(text, "Чат не найден"))
        return JSONObject(text).optJSONArray("messages") ?: JSONArray()
    }

    fun models(prefs: Prefs): JSONObject {
        val conn = open(prefs.baseUrl, "/api/models", prefs.token, "GET", null)
        val text = readBody(conn)
        if (conn.responseCode !in 200..299) throw ApiException(conn.responseCode, errorTextFrom(text, "Модели недоступны"))
        return JSONObject(text)
    }

    /** Отправка сообщения с SSE-стримом: onToken вызывается на каждый кусочек ответа. */
    fun sendMessage(
        prefs: Prefs,
        chatId: String,
        content: String,
        effort: String,
        provider: String,
        model: String,
        onToken: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        val body = JSONObject()
            .put("content", content)
            .put("effort", effort)
            .put("provider", provider)
            .put("model", model)
        val conn = open(prefs.baseUrl, "/api/chats/$chatId/messages", prefs.token, "POST", body)
        if (conn.responseCode !in 200..299) {
            val text = readBody(conn)
            onError(errorTextFrom(text, "Ошибка ${conn.responseCode}"))
            return
        }
        val reader = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8))
        var line: String?
        while (reader.readLine().also { line = it } != null) {
            val l = line ?: continue
            if (!l.startsWith("data: ")) continue
            try {
                val ev = JSONObject(l.substring(6))
                when (ev.optString("type")) {
                    "token" -> onToken(ev.optString("delta"))
                    "error" -> onError(ev.optString("message"))
                }
            } catch (e: Exception) { /* служебная строка — пропускаем */ }
        }
        reader.close()
    }
}
