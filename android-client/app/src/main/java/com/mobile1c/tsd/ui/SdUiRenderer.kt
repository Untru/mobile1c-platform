package com.mobile1c.tsd.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mobile1c.tsd.model.SdUiScreen
import com.mobile1c.tsd.model.SdUiWidget
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonPrimitive

/**
 * Универсальный Jetpack Compose рендерер Server-Driven UI (Material 3 Industrial).
 * Все интерактивные элементы имеют высоту >= 54–56dp для уверенной работы в перчатках.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SdUiScreenView(
    screen: SdUiScreen,
    formValues: MutableMap<String, String>,
    onBack: () -> Unit,
    onAction: (event: String, actionId: String, selectedRow: Map<String, JsonElement>?) -> Unit
) {
    var menuExpanded by remember { mutableStateOf(false) }
    val pinnedBottom = screen.widgets.filter { it.pinnedBottom }
    val bodyWidgets = screen.widgets.filterNot { it.pinnedBottom }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(screen.title, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                navigationIcon = {
                    TextButton(onClick = onBack, modifier = Modifier.defaultMinSize(minHeight = 48.dp)) {
                        Text("←", fontSize = 22.sp, color = Color.White)
                    }
                },
                actions = {
                    if (screen.contextMenu.isNotEmpty()) {
                        Box {
                            TextButton(onClick = { menuExpanded = true }) {
                                Text("⋮", fontSize = 22.sp, color = Color.White)
                            }
                            DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                                screen.contextMenu.forEach { item ->
                                    DropdownMenuItem(
                                        text = { Text(item.title, fontSize = 15.sp, fontWeight = FontWeight.Medium) },
                                        onClick = {
                                            menuExpanded = false
                                            onAction("context_action", item.id, null)
                                        }
                                    )
                                }
                            }
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color(0xFF101828),
                    titleContentColor = Color.White
                )
            )
        },
        bottomBar = {
            if (pinnedBottom.isNotEmpty()) {
                Surface(shadowElevation = 6.dp) {
                    Column(Modifier.fillMaxWidth().padding(12.dp)) {
                        pinnedBottom.forEach { w ->
                            RenderWidget(w, formValues, onAction)
                        }
                    }
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(bodyWidgets) { widget ->
                RenderWidget(widget, formValues, onAction)
            }
        }
    }
}

@Composable
private fun RenderWidget(
    w: SdUiWidget,
    formValues: MutableMap<String, String>,
    onAction: (String, String, Map<String, JsonElement>?) -> Unit
) {
    when (w.type) {
        "banner" -> {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFFE8F0FE), RoundedCornerShape(10.dp))
                    .padding(12.dp)
            ) {
                Text(w.text.orEmpty(), color = Color(0xFF174EA6), fontSize = 14.sp, fontWeight = FontWeight.Medium)
            }
        }
        "label" -> {
            Column(Modifier.fillMaxWidth()) {
                if (!w.caption.isNullOrBlank() && !w.hideCaption) {
                    Text(w.caption, fontSize = 12.sp, color = Color(0xFF667085))
                }
                Text(
                    text = w.text.orEmpty(),
                    fontSize = if (w.bold) 19.sp else 15.sp,
                    fontWeight = if (w.bold) FontWeight.Bold else FontWeight.Normal
                )
            }
        }
        "toggle_segmented" -> {
            val current = formValues[w.id] ?: w.options.firstOrNull()?.key.orEmpty()
            Row(Modifier.fillMaxWidth().height(56.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                w.options.forEach { opt ->
                    val selected = current == opt.key
                    Button(
                        onClick = { formValues[w.id] = opt.key },
                        modifier = Modifier.weight(1f).fillMaxHeight(),
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (selected) Color(0xFF1B873F) else Color(0xFFE4E7EC),
                            contentColor = if (selected) Color.White else Color(0xFF101828)
                        )
                    ) {
                        Text(opt.label, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        "text_input" -> {
            var text by remember(w.id) { mutableStateOf(formValues[w.id] ?: "") }
            OutlinedTextField(
                value = text,
                onValueChange = {
                    text = it
                    formValues[w.id] = it
                },
                label = { Text(w.caption ?: w.placeholder.orEmpty()) },
                modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp),
                singleLine = true
            )
        }
        "number_stepper" -> {
            var qty by remember(w.id) { mutableStateOf(formValues[w.id]?.toIntOrNull() ?: 1) }
            Row(Modifier.fillMaxWidth().height(60.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { qty = maxOf(0, qty - 1); formValues[w.id] = qty.toString() }, modifier = Modifier.width(64.dp).fillMaxHeight()) {
                    Text("−", fontSize = 24.sp)
                }
                Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    Text(qty.toString(), fontSize = 26.sp, fontWeight = FontWeight.Bold)
                }
                Button(onClick = { qty += 1; formValues[w.id] = qty.toString() }, modifier = Modifier.width(64.dp).fillMaxHeight()) {
                    Text("+", fontSize = 24.sp)
                }
            }
        }
        "dynamic_table" -> {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                w.rows.forEach { row ->
                    val status = row["status"]?.jsonPrimitive?.content.orEmpty()
                    val bg = when (status) {
                        "match" -> Color(0xFFE6F4EA)
                        "warn" -> Color(0xFFFEF7E0)
                        else -> Color.White
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 60.dp)
                            .background(bg, RoundedCornerShape(10.dp))
                            .clickable { w.onRowClick?.let { onAction("click", it, row) } }
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(Modifier.weight(3f)) {
                            Text(
                                row["nomenclature"]?.jsonPrimitive?.content
                                    ?: row["partnerName"]?.jsonPrimitive?.content
                                    ?: row["supplier"]?.jsonPrimitive?.content.orEmpty(),
                                fontWeight = FontWeight.Bold,
                                fontSize = 15.sp
                            )
                            Text(
                                row["characteristic"]?.jsonPrimitive?.content
                                    ?: row["orderInfo"]?.jsonPrimitive?.content
                                    ?: row["orderNumber"]?.jsonPrimitive?.content.orEmpty(),
                                fontSize = 13.sp,
                                color = Color(0xFF667085)
                            )
                        }
                        if (w.swipeLeft != null) {
                            Button(
                                onClick = { onAction("swipe", w.swipeLeft.actionId, row) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFC5221F)),
                                modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                            ) {
                                Text(w.swipeLeft.title, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
        "group" -> {
            if (w.orientation == "horizontal") {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    w.children.forEach { ch -> Box(Modifier.weight(1f)) { RenderWidget(ch, formValues, onAction) } }
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    w.children.forEach { ch -> RenderWidget(ch, formValues, onAction) }
                }
            }
        }
        "button" -> {
            val containerColor = when (w.style) {
                "danger" -> Color(0xFFC5221F)
                "secondary" -> Color(0xFFD0D5DD)
                else -> Color(0xFF1B873F)
            }
            val textColor = if (w.style == "secondary") Color(0xFF101828) else Color.White
            Button(
                onClick = { w.actionId?.let { onAction("click", it, null) } },
                modifier = Modifier.fillMaxWidth().height(56.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = containerColor, contentColor = textColor)
            ) {
                Text(w.title.orEmpty(), fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
        }
    }
}
