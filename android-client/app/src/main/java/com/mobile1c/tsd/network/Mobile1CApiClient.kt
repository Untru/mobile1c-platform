package com.mobile1c.tsd.network

import com.mobile1c.tsd.model.AuthRequest
import com.mobile1c.tsd.model.AuthResponse
import com.mobile1c.tsd.model.SdUiScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class Mobile1CApiClient(
    private val baseUrl: String
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val mediaType = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    var authToken: String? = null

    suspend fun authenticate(req: AuthRequest): AuthResponse = withContext(Dispatchers.IO) {
        val body = json.encodeToString(req).toRequestBody(mediaType)
        val request = Request.Builder().url("$baseUrl/auth").post(body).build()
        http.newCall(request).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            val parsed = json.decodeFromString<AuthResponse>(raw)
            if (parsed.ok) authToken = parsed.token
            parsed
        }
    }

    suspend fun restoreSession(deviceId: String): SdUiScreen = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url("$baseUrl/session/restore?deviceId=$deviceId")
            .header("Authorization", "Bearer ${authToken.orEmpty()}")
            .get()
            .build()
        http.newCall(request).execute().use { resp ->
            json.decodeFromString(resp.body?.string().orEmpty())
        }
    }

    suspend fun startOperation(deviceId: String, operationCode: String): SdUiScreen = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            put("deviceId", deviceId)
            put("operationCode", operationCode)
        }
        val request = Request.Builder()
            .url("$baseUrl/operation/start")
            .header("Authorization", "Bearer ${authToken.orEmpty()}")
            .post(payload.toString().toRequestBody(mediaType))
            .build()
        http.newCall(request).execute().use { resp ->
            json.decodeFromString(resp.body?.string().orEmpty())
        }
    }

    suspend fun sendEvent(
        sessionId: String,
        formId: String,
        event: String,
        requestId: String,
        payload: JsonObject,
        ifNoneMatch: String? = null
    ): SdUiScreen? = withContext(Dispatchers.IO) {
        val bodyObj = buildJsonObject {
            put("sessionId", sessionId)
            put("formId", formId)
            put("event", event)
            put("requestId", requestId)
            put("payload", payload)
        }
        val builder = Request.Builder()
            .url("$baseUrl/form/event")
            .header("Authorization", "Bearer ${authToken.orEmpty()}")
            .post(bodyObj.toString().toRequestBody(mediaType))
        if (!ifNoneMatch.isNullOrBlank()) builder.header("If-None-Match", ifNoneMatch)

        http.newCall(builder.build()).execute().use { resp ->
            if (resp.code == 304) return@withContext null
            json.decodeFromString(resp.body?.string().orEmpty())
        }
    }
}
