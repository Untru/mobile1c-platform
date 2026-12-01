package com.mobile1c.tsd.hardware

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.Socket

/**
 * Унифицированный слой печати этикеток (ZPL / TSPL / ESC-POS) на сетевые (TCP/9100)
 * и Bluetooth-принтеры этикеток.
 */
object LabelPrinterManager {
    suspend fun printTcp(host: String, port: Int = 9100, rawPayload: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                Socket(host, port).use { socket ->
                    socket.getOutputStream().use { out ->
                        out.write(rawPayload.toByteArray(Charsets.UTF_8))
                        out.flush()
                    }
                }
            }
        }
}

/**
 * Интерфейс UHF RFID-считывателя (регулировка мощности dBm, массовая инвентаризация,
 * поиск конкретной метки по принципу «тепло/холодно» / RSSI Geiger).
 */
interface RfidManager {
    fun setAntennaPower(dbm: Int)
    fun startInventory(onTagRead: (epc: String, rssi: Int) -> Unit)
    fun startGeigerSearch(targetEpc: String, onProximityPercent: (Int) -> Unit)
    fun stop()
}
