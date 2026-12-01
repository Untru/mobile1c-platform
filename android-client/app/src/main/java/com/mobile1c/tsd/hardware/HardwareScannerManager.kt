package com.mobile1c.tsd.hardware

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build

/**
 * Единый приёмник Broadcast-интентов аппаратных 1D/2D сканеров промышленных ТСД:
 * - Zebra DataWedge (com.symbol.datawedge.api.RESULT_ACTION)
 * - Honeywell (com.honeywell.decode.intent.action.EDIT_DATA)
 * - Urovo / Newland (android.intent.ACTION_DECODE_DATA, nlscan.action.SCANNER_RESULT)
 * - Chainway / Mindeo / Generic (com.scanner.broadcast, com.android.server.scannerservice.broadcast)
 * - Datalogic (com.datalogic.decodewedge.decode_action)
 * - CipherLab (com.cipherlab.barcodebaseapi.PASS_DATA_2_APP)
 * - Атол Smart (com.atol.barcodeservice.BARCODE_DATA)
 * + поддержка произвольного пользовательского Intent Action / Extra Key из настроек!
 */
class HardwareScannerManager(
    private val context: Context,
    private var customAction: String? = null,
    private var customExtraKey: String? = null,
    private val onBarcodeScanned: (rawCode: String, parsed: ParsedBarcode) -> Unit
) {
    private val defaultActions = listOf(
        "com.symbol.datawedge.api.RESULT_ACTION",
        "com.honeywell.decode.intent.action.EDIT_DATA",
        "android.intent.ACTION_DECODE_DATA",
        "nlscan.action.SCANNER_RESULT",
        "com.scanner.broadcast",
        "com.android.server.scannerservice.broadcast",
        "com.datalogic.decodewedge.decode_action",
        "com.cipherlab.barcodebaseapi.PASS_DATA_2_APP",
        "com.atol.barcodeservice.BARCODE_DATA"
    )

    private val defaultExtraKeys = listOf(
        "com.symbol.datawedge.data_string",
        "com.datalogic.decodewedge.decode_data",
        "data",
        "barcode_string",
        "SCAN_BARCODE1",
        "scannerdata",
        "value",
        "barcode"
    )

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent == null) return
            val keys = buildList {
                if (!customExtraKey.isNullOrBlank()) add(customExtraKey!!)
                addAll(defaultExtraKeys)
            }
            var raw: String? = null
            for (k in keys) {
                val str = intent.getStringExtra(k)
                if (!str.isNullOrBlank()) {
                    raw = str
                    break
                }
                val bytes = intent.getByteArrayExtra(k)
                if (bytes != null && bytes.isNotEmpty()) {
                    raw = String(bytes, Charsets.UTF_8)
                    break
                }
            }
            val trimmed = raw?.trim().orEmpty()
            if (trimmed.isNotEmpty()) {
                onBarcodeScanned(trimmed, parseGs1(trimmed))
            }
        }
    }

    fun updateCustomIntent(action: String?, extraKey: String?) {
        unregister()
        customAction = action?.trim()?.ifBlank { null }
        customExtraKey = extraKey?.trim()?.ifBlank { null }
        register()
    }

    fun register() {
        val filter = IntentFilter().apply {
            defaultActions.forEach { addAction(it) }
            if (!customAction.isNullOrBlank()) addAction(customAction)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            context.registerReceiver(receiver, filter)
        }
    }

    fun unregister() {
        runCatching { context.unregisterReceiver(receiver) }
    }

    data class ParsedBarcode(
        val type: String,
        val raw: String,
        val ean13: String? = null,
        val serial: String? = null
    )

    companion object {
        private val gs1ParenRegex = Regex("""^\(01\)(\d{14})\(21\)([^(]+)""")
        private val gs1RawRegex = Regex("""^01(\d{14})21([^\u001d]{4,20})""")

        fun parseGs1(raw: String): ParsedBarcode {
            gs1ParenRegex.find(raw)?.let { m ->
                val gtin = m.groupValues[1]
                return ParsedBarcode("datamatrix_kiz", raw, gtin.removePrefix("0"), m.groupValues[2])
            }
            gs1RawRegex.find(raw)?.let { m ->
                val gtin = m.groupValues[1]
                return ParsedBarcode("datamatrix_kiz", raw, gtin.removePrefix("0"), m.groupValues[2])
            }
            if (raw.startsWith("BADGE:")) return ParsedBarcode("badge", raw)
            if (raw.startsWith("CELL-")) return ParsedBarcode("cell", raw)
            if (raw.startsWith("EPC:")) return ParsedBarcode("rfid", raw)
            return ParsedBarcode("barcode", raw, raw)
        }
    }
}
