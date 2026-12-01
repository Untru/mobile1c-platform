package com.mobile1c.tsd

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.mobile1c.tsd.hardware.HardwareScannerManager
import com.mobile1c.tsd.model.AuthRequest
import com.mobile1c.tsd.model.OperationSummary
import com.mobile1c.tsd.model.SdUiScreen
import com.mobile1c.tsd.network.Mobile1CApiClient
import com.mobile1c.tsd.offline.OfflineQueueRepository
import com.mobile1c.tsd.ui.SdUiScreenView
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

class MainActivity : ComponentActivity() {
    // Для Android Emulator адрес локального сервера: http://10.0.2.2:3100/hs/mobile_platform/v1
    private val api = Mobile1CApiClient("http://10.0.2.2:3100/hs/mobile_platform/v1")
    private val deviceId = "TSD-ANDROID-01"
    private lateinit var offlineRepo: OfflineQueueRepository
    private lateinit var scanner: HardwareScannerManager

    private var onScanCallback: ((String) -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        offlineRepo = OfflineQueueRepository(this)
        scanner = HardwareScannerManager(this) { raw, _ -> onScanCallback?.invoke(raw) }

        setContent {
            var operations by remember { mutableStateOf<List<OperationSummary>>(emptyList()) }
            var activeScreen by remember { mutableStateOf<SdUiScreen?>(null) }
            var loggedIn by remember { mutableStateOf(false) }
            val formValues = remember { mutableStateMapOf<String, String>() }

            DisposableEffect(Unit) {
                onScanCallback = { barcode ->
                    val screen = activeScreen
                    if (screen != null) {
                        lifecycleScope.launch {
                            val payload = buildJsonObject { put("scanData", barcode) }
                            val next = api.sendEvent(
                                screen.sessionId,
                                screen.formId,
                                "scan",
                                UUID.randomUUID().toString(),
                                payload
                            )
                            if (next != null) activeScreen = next
                        }
                    }
                }
                onDispose { onScanCallback = null }
            }

            MaterialTheme {
                when {
                    !loggedIn -> {
                        Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.Center) {
                            Text("Mobile1C ТСД", style = MaterialTheme.typography.headlineMedium)
                            Spacer(Modifier.height(16.dp))
                            Button(
                                onClick = {
                                    lifecycleScope.launch {
                                        val auth = api.authenticate(AuthRequest("ivanov", "1234", null, deviceId))
                                        if (auth.ok) {
                                            offlineRepo.saveToken(auth.token)
                                            operations = auth.operations
                                            loggedIn = true
                                            val restored = api.restoreSession(deviceId)
                                            if (restored.restored) activeScreen = restored
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(56.dp)
                            ) {
                                Text("ВОЙТИ (ivanov / 1234)")
                            }
                        }
                    }
                    activeScreen == null -> {
                        Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Выберите операцию", style = MaterialTheme.typography.titleLarge)
                            operations.forEach { op ->
                                Button(
                                    onClick = {
                                        lifecycleScope.launch {
                                            activeScreen = api.startOperation(deviceId, op.code)
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth().height(60.dp)
                                ) {
                                    Text(op.name)
                                }
                            }
                        }
                    }
                    else -> {
                        val current = activeScreen!!
                        SdUiScreenView(
                            screen = current,
                            formValues = formValues,
                            onBack = {
                                lifecycleScope.launch {
                                    val next = api.sendEvent(
                                        current.sessionId,
                                        current.formId,
                                        "back",
                                        UUID.randomUUID().toString(),
                                        buildJsonObject {}
                                    )
                                    activeScreen = if (next?.action == "exit_to_menu") null else next
                                }
                            },
                            onAction = { event, actionId, selectedRow ->
                                lifecycleScope.launch {
                                    val payload = buildJsonObject {
                                        put("actionId", actionId)
                                        put("values", buildJsonObject {
                                            formValues.forEach { (k, v) -> put(k, JsonPrimitive(v)) }
                                        })
                                        if (selectedRow != null) {
                                            put("selectedRow", buildJsonObject {
                                                selectedRow.forEach { (k, v) -> put(k, v) }
                                            })
                                        }
                                    }
                                    val next = api.sendEvent(
                                        current.sessionId,
                                        current.formId,
                                        event,
                                        UUID.randomUUID().toString(),
                                        payload
                                    )
                                    activeScreen = if (next?.action == "exit_to_menu") null else next
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        scanner.register()
    }

    override fun onPause() {
        super.onPause()
        scanner.unregister()
    }
}
