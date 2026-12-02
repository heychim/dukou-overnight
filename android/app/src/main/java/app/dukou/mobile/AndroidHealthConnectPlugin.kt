package app.dukou.mobile

import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException
import java.time.Duration
import java.time.Instant
import kotlin.reflect.KClass
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "AndroidHealthConnect")
class AndroidHealthConnectPlugin : Plugin() {

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val permissionContract = PermissionController.createRequestPermissionResultContract()
    private var appActive = false

    private fun healthCall(call: PluginCall, errorCode: String, work: suspend () -> Unit) {
        pluginScope.launch {
            try { work() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { call.reject("Health Connect request failed", errorCode) }
        }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        appActive = true
        notifyListeners("appStateChange", JSObject().put("isActive", true))
    }

    override fun handleOnPause() {
        appActive = false
        notifyListeners("appStateChange", JSObject().put("isActive", false))
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        pluginScope.cancel()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        resolveStatus(call)
    }

    @PluginMethod
    fun getAppState(call: PluginCall) {
        call.resolve(JSObject().put("isActive", appActive))
    }

    @PluginMethod
    fun configureSleepSync(call: PluginCall) {
        healthCall(call, "health_sleep_configuration_failed") {
            HealthSleepSync.configure(context, call.getString("gatewayBaseUrl") ?: "")
            resolveStatus(call)
        }
    }

    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        if (sdkStatus() != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect is unavailable", "health_connect_unavailable")
            return
        }
        val intent: Intent = permissionContract.createIntent(context, allPermissions())
        startActivityForResult(call, intent, "healthPermissionsResult")
    }

    @ActivityCallback
    fun healthPermissionsResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        permissionContract.parseResult(result.resultCode, result.data)
        resolveStatus(call)
    }

    @PluginMethod
    fun readRecords(call: PluginCall) {
        val to = parseInstant(call.getString("to"))
        val fromByType = call.getObject("fromByType")
        val requestedTypes = requestedTypes(call)
        if (to == null || fromByType == null || requestedTypes.isEmpty()) {
            call.reject("Invalid Health Connect read range", "invalid_health_connect_range")
            return
        }
        if (sdkStatus() != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect is unavailable", "health_connect_unavailable")
            return
        }

        healthCall(call, "health_connect_read_failed") {
            val client = HealthConnectClient.getOrCreate(context)
            val granted = client.permissionController.getGrantedPermissions()
            val records = JSArray()
            val typeResults = JSArray()

            requestedTypes.forEach { type ->
                val from = parseInstant(fromByType.optString(type, ""))
                if (from == null || !from.isBefore(to)) {
                    typeResults.put(typeResult(type, "error", 0, "invalid_range"))
                    return@forEach
                }
                if (!granted.contains(permissionForType(type))) {
                    typeResults.put(typeResult(type, "permission_denied", 0, "permission_denied"))
                    return@forEach
                }
                try {
                    val nextRecords = readType(client, type, from, to)
                    if (type == "SleepSessionRecord" && !client.permissionController.getGrantedPermissions().contains(permissionForType(type))) {
                        typeResults.put(typeResult(type, "permission_denied", 0, "permission_denied"))
                        return@forEach
                    }
                    nextRecords.forEach(records::put)
                    typeResults.put(typeResult(type, "success", nextRecords.size, ""))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    typeResults.put(typeResult(type, "error", 0, safeReadError(error)))
                }
            }

            call.resolve(JSObject().put("records", records).put("typeResults", typeResults))
        }
    }

    private fun resolveStatus(call: PluginCall) {
        healthCall(call, "health_connect_status_failed") {
            val status = sdkStatus()
            val granted = if (status == HealthConnectClient.SDK_AVAILABLE) {
                HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions()
            } else {
                emptySet()
            }
            val types = JSArray()
            TYPE_CLASSES.keys.forEach { type ->
                types.put(
                    JSObject()
                        .put("type", type)
                        .put("permissionGranted", granted.contains(permissionForType(type)))
                )
            }
            call.resolve(
                JSObject()
                    .put("supported", status == HealthConnectClient.SDK_AVAILABLE)
                    .put("sdkStatus", sdkStatusLabel(status))
                    .put("types", types)
                    .put("sleepBackground", HealthSleepSync.reconcile(context))
            )
        }
    }

    private fun sdkStatus(): Int = HealthConnectClient.getSdkStatus(context)

    private fun sdkStatusLabel(status: Int): String = when (status) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "provider_update_required"
        else -> "unavailable"
    }

    private fun requestedTypes(call: PluginCall): List<String> {
        val input = call.getArray("types")
        val requested = if (input == null) {
            TYPE_CLASSES.keys.toList()
        } else {
            (0 until input.length()).map { input.getString(it) }
        }
        return requested.filter(TYPE_CLASSES::containsKey).distinct()
    }

    private fun allPermissions(): Set<String> {
        val permissions = TYPE_CLASSES.keys.map(::permissionForType).toMutableSet()
        if (HealthSleepSync.backgroundSupported(HealthConnectClient.getOrCreate(context))) {
            permissions.add(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND)
        }
        return permissions
    }

    private fun permissionForType(type: String): String = HealthPermission.getReadPermission(
        TYPE_CLASSES.getValue(type)
    )

    private suspend fun readType(
        client: HealthConnectClient,
        type: String,
        from: Instant,
        to: Instant
    ): List<JSObject> = when (type) {
        "HeartRateRecord" -> readAll<HeartRateRecord>(client, from, to).map(::heartRateRecord)
        "SleepSessionRecord" -> HealthSleepRecords.read(client, from, to)
        else -> emptyList()
    }

    private suspend inline fun <reified T : Record> readAll(
        client: HealthConnectClient,
        from: Instant,
        to: Instant
    ): List<T> {
        val records = mutableListOf<T>()
        var pageToken: String? = null
        do {
            val response = client.readRecords(
                ReadRecordsRequest(
                    recordType = T::class,
                    timeRangeFilter = TimeRangeFilter.between(from, to),
                    ascendingOrder = true,
                    pageSize = 1000,
                    pageToken = pageToken
                )
            )
            records.addAll(response.records)
            pageToken = response.pageToken
        } while (pageToken != null)
        return records
    }

    private fun heartRateRecord(record: HeartRateRecord): JSObject {
        val samples = JSArray()
        record.samples.forEach { sample ->
            samples.put(JSObject().put("time", sample.time.toString()).put("bpm", sample.beatsPerMinute))
        }
        val average = record.samples.map { it.beatsPerMinute }.average().takeIf(Double::isFinite)
        return baseRecord(
            "HeartRateRecord",
            record.metadata,
            record.startTime,
            record.endTime,
            average,
            JSObject().put("unit", "bpm").put("samples", samples)
        )
    }

    private fun baseRecord(
        type: String,
        metadata: Metadata,
        startTime: Instant,
        endTime: Instant?,
        valueNum: Double?,
        valueJson: JSObject
    ): JSObject {
        val result = JSObject()
            .put("record_id", "hc:$type:${metadata.id}")
            .put("type", type)
            .put("start_time", startTime.toString())
            .put("value_json", valueJson)
        if (endTime != null) result.put("end_time", endTime.toString())
        if (valueNum != null && valueNum.isFinite()) result.put("value_num", valueNum)
        return result
    }

    private fun typeResult(type: String, status: String, count: Int, error: String): JSObject {
        val result = JSObject().put("type", type).put("status", status).put("count", count)
        if (error.isNotEmpty()) result.put("error", error)
        return result
    }

    private fun safeReadError(error: Exception): String = when (error) {
        is SecurityException -> "permission_revoked"
        is IOException -> "provider_io_error"
        is IllegalStateException -> "provider_busy_or_unavailable"
        else -> "read_failed"
    }

    private fun parseInstant(value: String?): Instant? = try {
        Instant.parse(value?.trim().orEmpty())
    } catch (_: Exception) {
        null
    }

    companion object {
        private val TYPE_CLASSES: LinkedHashMap<String, KClass<out Record>> = linkedMapOf(
            "HeartRateRecord" to HeartRateRecord::class,
            "SleepSessionRecord" to SleepSessionRecord::class,
        )
    }
}
