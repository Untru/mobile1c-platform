package com.mobile1c.tsd.offline

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class QueuedEvent(
    val requestId: String,
    val sessionId: String,
    val formId: String,
    val event: String,
    val payloadJson: String
)

data class AppSettings(
    val serverUrl: String = DEFAULT_SERVER_URL,
    val intentsEnabled: Boolean = true,
    val customIntentAction: String = "",
    val customIntentExtraKey: String = ""
) {
    companion object {
        const val DEFAULT_SERVER_URL = "http://192.168.1.81:8314/demo_receipt/hs/mobile_platform"
    }
}

/**
 * Хранилище настроек (URL базы 1С, параметры Intent-сканера) и локальной оффлайн-очереди.
 */
class OfflineQueueRepository(context: Context) {
    private val prefs = context.getSharedPreferences("mobile1c_tsd_store", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    fun saveSettings(s: AppSettings) {
        prefs.edit()
            .putString("server_url", s.serverUrl.trim().trimEnd('/'))
            .putBoolean("intents_enabled", s.intentsEnabled)
            .putString("custom_intent_action", s.customIntentAction.trim())
            .putString("custom_intent_extra", s.customIntentExtraKey.trim())
            .apply()
    }

    fun loadSettings(): AppSettings = AppSettings(
        serverUrl = prefs.getString("server_url", AppSettings.DEFAULT_SERVER_URL) ?: AppSettings.DEFAULT_SERVER_URL,
        intentsEnabled = prefs.getBoolean("intents_enabled", true),
        customIntentAction = prefs.getString("custom_intent_action", "") ?: "",
        customIntentExtraKey = prefs.getString("custom_intent_extra", "") ?: ""
    )

    fun saveToken(token: String) = prefs.edit().putString("auth_token", token).apply()
    fun loadToken(): String? = prefs.getString("auth_token", null)

    fun enqueue(item: QueuedEvent) {
        val list = getAll().toMutableList()
        list.add(item)
        prefs.edit().putString("offline_queue", json.encodeToString(list)).apply()
    }

    fun getAll(): List<QueuedEvent> {
        val raw = prefs.getString("offline_queue", null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<QueuedEvent>>(raw) }.getOrDefault(emptyList())
    }

    fun removeByRequestId(requestId: String) {
        val remaining = getAll().filterNot { it.requestId == requestId }
        prefs.edit().putString("offline_queue", json.encodeToString(remaining)).apply()
    }
}
