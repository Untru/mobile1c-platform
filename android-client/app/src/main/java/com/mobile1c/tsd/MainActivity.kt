package com.mobile1c.tsd

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import com.mobile1c.tsd.hardware.HardwareScannerManager
import com.mobile1c.tsd.model.AuthRequest
import com.mobile1c.tsd.model.OperationSummary
import com.mobile1c.tsd.model.SdUiScreen
import com.mobile1c.tsd.network.Mobile1CApiClient
import com.mobile1c.tsd.offline.AppSettings
import com.mobile1c.tsd.offline.OfflineQueueRepository
import com.mobile1c.tsd.ui.SdUiScreenView
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

class MainActivity : ComponentActivity() {
    private val deviceId = "TSD-ANDROID-01"
    private lateinit var repo: OfflineQueueRepository
    private lateinit var scanner: HardwareScannerManager
    private lateinit var api: Mobile1CApiClient

    private var intentsEnabled = true
    private var onScanCallback: ((String) -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = OfflineQueueRepository(this)
        val initialSettings = repo.loadSettings()
        intentsEnabled = initialSettings.intentsEnabled
        api = Mobile1CApiClient(initialSettings.serverUrl)
        scanner = HardwareScannerManager(
            context = this,
            customAction = initialSettings.customIntentAction.ifBlank { null },
            customExtraKey = initialSettings.customIntentExtraKey.ifBlank { null }
        ) { raw, _ ->
            if (intentsEnabled) {
                runOnUiThread { onScanCallback?.invoke(raw) }
            }
        }

        setContent {
            var settings by remember { mutableStateOf(initialSettings) }
            var showSettings by remember { mutableStateOf(false) }
            var lastTestScan by remember { mutableStateOf("— ожидает скан Intent —") }

            var loginInput by remember { mutableStateOf("ivanov") }
            var passwordInput by remember { mutableStateOf("1234") }
            var statusMessage by remember { mutableStateOf<String?>(null) }

            var operations by remember { mutableStateOf<List<OperationSummary>>(emptyList()) }
            var activeScreen by remember { mutableStateOf<SdUiScreen?>(null) }
            var loggedIn by remember { mutableStateOf(false) }
            val formValues = remember { mutableStateMapOf<String, String>() }

            fun showFeedback(screen: SdUiScreen?) {
                val eff = screen?.effects ?: return
                val msg = eff.error ?: eff.toast
                if (!msg.isNullOrBlank()) {
                    Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                }
            }

            DisposableEffect(showSettings, activeScreen, loggedIn) {
                onScanCallback = { barcode ->
                    lastTestScan = barcode
                    if (showSettings) {
                        Toast.makeText(this@MainActivity, "Intent получен: $barcode", Toast.LENGTH_SHORT).show()
                    } else if (!loggedIn && barcode.startsWith("BADGE:")) {
                        lifecycleScope.launch {
                            runCatching {
                                val auth = api.authenticate(AuthRequest(badge = barcode, deviceId = deviceId))
                                if (auth.ok) {
                                    repo.saveToken(auth.token)
                                    operations = auth.operations
                                    loggedIn = true
                                } else {
                                    statusMessage = auth.error ?: "Ошибка входа по бейджу"
                                }
                            }.onFailure { statusMessage = "Ошибка сети: ${it.message}" }
                        }
                    } else if (activeScreen != null) {
                        val screen = activeScreen!!
                        lifecycleScope.launch {
                            runCatching {
                                val payload = buildJsonObject { put("scanData", barcode) }
                                val next = api.sendEvent(
                                    screen.sessionId,
                                    screen.formId,
                                    "scan",
                                    UUID.randomUUID().toString(),
                                    payload
                                )
                                showFeedback(next)
                                if (next != null) {
                                    activeScreen = if (next.action == "exit_to_menu") null else next
                                }
                            }.onFailure {
                                Toast.makeText(this@MainActivity, "Ошибка связи с 1С: ${it.message}", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
                onDispose { onScanCallback = null }
            }

            MaterialTheme {
                when {
                    showSettings -> {
                        SettingsScreen(
                            current = settings,
                            lastTestScan = lastTestScan,
                            onSave = { updated ->
                                settings = updated
                                repo.saveSettings(updated)
                                intentsEnabled = updated.intentsEnabled
                                api = Mobile1CApiClient(updated.serverUrl)
                                scanner.updateCustomIntent(updated.customIntentAction, updated.customIntentExtraKey)
                                Toast.makeText(this@MainActivity, "Настройки сохранены", Toast.LENGTH_SHORT).show()
                                showSettings = false
                            },
                            onBack = { showSettings = false }
                        )
                    }
                    !loggedIn -> {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .padding(20.dp),
                            verticalArrangement = Arrangement.Center
                        ) {
                            Text("Mobile1C ТСД", fontSize = 26.sp, fontWeight = FontWeight.Bold)
                            Text("Сервер: ${settings.serverUrl}", fontSize = 12.sp, color = Color(0xFF667085))
                            Spacer(Modifier.height(16.dp))
                            OutlinedTextField(
                                value = loginInput,
                                onValueChange = { loginInput = it },
                                label = { Text("Логин (или скан бейджа)") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true
                            )
                            Spacer(Modifier.height(10.dp))
                            OutlinedTextField(
                                value = passwordInput,
                                onValueChange = { passwordInput = it },
                                label = { Text("Пароль / PIN") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true
                            )
                            if (!statusMessage.isNullOrBlank()) {
                                Spacer(Modifier.height(10.dp))
                                Text(statusMessage!!, color = Color(0xFFC5221F), fontSize = 13.sp)
                            }
                            Spacer(Modifier.height(16.dp))
                            Button(
                                onClick = {
                                    statusMessage = null
                                    lifecycleScope.launch {
                                        runCatching {
                                            val auth = api.authenticate(AuthRequest(loginInput, passwordInput, null, deviceId))
                                            if (auth.ok) {
                                                repo.saveToken(auth.token)
                                                operations = auth.operations
                                                loggedIn = true
                                                val restored = api.restoreSession(deviceId)
                                                if (restored.restored) activeScreen = restored
                                            } else {
                                                statusMessage = auth.error ?: "Неверный логин или пароль"
                                            }
                                        }.onFailure {
                                            statusMessage = "Нет связи с 1С (${settings.serverUrl}): ${it.message}"
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(56.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B873F))
                            ) {
                                Text("ВОЙТИ В 1С", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            }
                            Spacer(Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = { showSettings = true },
                                modifier = Modifier.fillMaxWidth().height(52.dp)
                            ) {
                                Text("⚙ НАСТРОЙКИ (URL БАЗЫ / INTENT)", fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                    activeScreen == null -> {
                        Column(
                            modifier = Modifier.fillMaxSize().padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Операции 1С", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                                TextButton(onClick = { showSettings = true }) { Text("⚙ Настройки") }
                            }
                            operations.forEach { op ->
                                Button(
                                    onClick = {
                                        lifecycleScope.launch {
                                            runCatching {
                                                activeScreen = api.startOperation(deviceId, op.code)
                                            }.onFailure {
                                                Toast.makeText(this@MainActivity, "Ошибка: ${it.message}", Toast.LENGTH_SHORT).show()
                                            }
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth().height(64.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B873F))
                                ) {
                                    Text(op.name, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            OutlinedButton(
                                onClick = { loggedIn = false },
                                modifier = Modifier.fillMaxWidth().height(50.dp)
                            ) {
                                Text("СМЕНИТЬ ПОЛЬЗОВАТЕЛЯ")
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
                                    runCatching {
                                        val next = api.sendEvent(
                                            current.sessionId,
                                            current.formId,
                                            "back",
                                            UUID.randomUUID().toString(),
                                            buildJsonObject {}
                                        )
                                        activeScreen = if (next?.action == "exit_to_menu") null else next
                                    }
                                }
                            },
                            onAction = { event, actionId, selectedRow ->
                                lifecycleScope.launch {
                                    runCatching {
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
                                        showFeedback(next)
                                        activeScreen = if (next?.action == "exit_to_menu") null else next
                                    }.onFailure {
                                        Toast.makeText(this@MainActivity, "Ошибка: ${it.message}", Toast.LENGTH_SHORT).show()
                                    }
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

@Composable
private fun SettingsScreen(
    current: AppSettings,
    lastTestScan: String,
    onSave: (AppSettings) -> Unit,
    onBack: () -> Unit
) {
    var serverUrl by remember { mutableStateOf(current.serverUrl) }
    var intentsEnabled by remember { mutableStateOf(current.intentsEnabled) }
    var customAction by remember { mutableStateOf(current.customIntentAction) }
    var customExtra by remember { mutableStateOf(current.customIntentExtraKey) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Настройки ТСД и 1С", fontSize = 22.sp, fontWeight = FontWeight.Bold)

        OutlinedTextField(
            value = serverUrl,
            onValueChange = { serverUrl = it },
            label = { Text("URL HTTP-сервиса базы 1С") },
            supportingText = { Text("Например: http://192.168.1.81:8314/demo_receipt/hs/mobile_platform") },
            modifier = Modifier.fillMaxWidth()
        )

        HorizontalDivider()
        Text("Настройки Intent-сканера ТСД", fontSize = 16.sp, fontWeight = FontWeight.Bold)

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text("Включить приём Broadcast Intent", fontSize = 15.sp)
            Switch(checked = intentsEnabled, onCheckedChange = { intentsEnabled = it })
        }

        Text(
            "Встроены профили: Zebra DataWedge, Honeywell, Urovo, Newland, Chainway, Datalogic, CipherLab, Атол Smart.",
            fontSize = 12.sp,
            color = Color(0xFF667085)
        )

        OutlinedTextField(
            value = customAction,
            onValueChange = { customAction = it },
            label = { Text("Свой Intent Action (опционально)") },
            placeholder = { Text("com.symbol.datawedge.api.RESULT_ACTION") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true
        )

        OutlinedTextField(
            value = customExtra,
            onValueChange = { customExtra = it },
            label = { Text("Свой Extra-ключ (опционально)") },
            placeholder = { Text("com.symbol.datawedge.data_string") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true
        )

        Surface(color = Color(0xFFE8F0FE), shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp)) {
                Text("Тест Intent-сканера (нажмите курок ТСД):", fontSize = 12.sp, color = Color(0xFF174EA6))
                Text(lastTestScan, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Color(0xFF101828))
            }
        }

        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = onBack, modifier = Modifier.weight(1f).height(54.dp)) {
                Text("ОТМЕНА")
            }
            Button(
                onClick = {
                    onSave(AppSettings(serverUrl, intentsEnabled, customAction, customExtra))
                },
                modifier = Modifier.weight(1f).height(54.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B873F))
            ) {
                Text("СОХРАНИТЬ", fontWeight = FontWeight.Bold)
            }
        }
    }
}
