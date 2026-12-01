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

/**
 * Локальная оффлайн-очередь событий сканирования (Optimistic Scan Queue)
 * + сохранение токена/сессии для мгновенного восстановления экрана после сбоя.
 */
class OfflineQueueRepository(context: Context) {
    private val prefs = context.getSharedPreferences("mobile1c_tsd_store", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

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
