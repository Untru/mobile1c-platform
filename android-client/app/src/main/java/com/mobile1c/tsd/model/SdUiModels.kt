package com.mobile1c.tsd.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class AuthRequest(
    val login: String? = null,
    val password: String? = null,
    val badge: String? = null,
    val deviceId: String
)

@Serializable
data class AuthResponse(
    val ok: Boolean = false,
    val token: String = "",
    val user: MobileUser? = null,
    val operations: List<OperationSummary> = emptyList(),
    val error: String? = null
)

@Serializable
data class MobileUser(
    val id: String,
    val name: String,
    val warehouseId: String = "",
    val warehouseName: String = ""
)

@Serializable
data class OperationSummary(
    val code: String,
    val name: String,
    val description: String = "",
    val color: String = "#1B873F"
)

@Serializable
data class SdUiScreen(
    val sessionId: String = "",
    val operationCode: String = "",
    val formId: String = "",
    val title: String = "",
    val backAction: String = "exit_to_menu",
    val restored: Boolean = false,
    val action: String? = null,
    val etag: String? = null,
    val contextMenu: List<ContextMenuItem> = emptyList(),
    val widgets: List<SdUiWidget> = emptyList(),
    val effects: SdUiEffects? = null
)

@Serializable
data class ContextMenuItem(
    val id: String,
    val title: String
)

@Serializable
data class SdUiEffects(
    val sound: String? = null,
    val vibrate: Boolean = false,
    val flash: String? = null,
    val tts: String? = null,
    val toast: String? = null,
    val error: String? = null,
    val printJob: PrintJob? = null
)

@Serializable
data class PrintJob(
    val format: String = "ZPL",
    val raw: String = ""
)

@Serializable
data class SdUiWidget(
    val type: String,
    val id: String = "",
    val title: String? = null,
    val caption: String? = null,
    val text: String? = null,
    val placeholder: String? = null,
    val style: String? = null,
    val actionId: String? = null,
    val onRowClick: String? = null,
    val bold: Boolean = false,
    val hideCaption: Boolean = false,
    val pinnedBottom: Boolean = false,
    val orientation: String? = null,
    val value: JsonElement? = null,
    val options: List<OptionItem> = emptyList(),
    val items: List<OptionItem> = emptyList(),
    val rows: List<Map<String, JsonElement>> = emptyList(),
    val swipeLeft: SwipeAction? = null,
    val children: List<SdUiWidget> = emptyList()
)

@Serializable
data class OptionItem(
    val key: String,
    val label: String
)

@Serializable
data class SwipeAction(
    val actionId: String,
    val title: String,
    val bgColor: String = "#C5221F",
    val textColor: String = "#FFFFFF"
)
