package app.dukou.mobile

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import java.time.Duration
import java.time.Instant

internal object HealthSleepRecords {
    suspend fun read(client: HealthConnectClient, from: Instant, to: Instant): List<JSObject> {
        val records = mutableListOf<JSObject>()
        var page: String? = null
        do {
            val result = client.readRecords(ReadRecordsRequest(SleepSessionRecord::class,
                timeRangeFilter = TimeRangeFilter.between(from, to), ascendingOrder = true,
                pageSize = 1000, pageToken = page))
            records.addAll(result.records.map(::encode))
            page = result.pageToken
        } while (!page.isNullOrEmpty())
        return records
    }

    private fun encode(record: SleepSessionRecord): JSObject {
        val stages = JSArray()
        record.stages.forEach { stage ->
            val label = when (stage.stage) {
                SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> "awake"
                SleepSessionRecord.STAGE_TYPE_REM -> "rem"
                SleepSessionRecord.STAGE_TYPE_DEEP -> "deep"
                SleepSessionRecord.STAGE_TYPE_LIGHT -> "light"
                SleepSessionRecord.STAGE_TYPE_SLEEPING -> "sleeping"
                else -> "unknown"
            }
            stages.put(JSObject().put("stage", label).put("start_time", stage.startTime.toString())
                .put("end_time", stage.endTime.toString()))
        }
        return JSObject().put("record_id", "hc:SleepSessionRecord:${record.metadata.id}")
            .put("type", "SleepSessionRecord").put("start_time", record.startTime.toString())
            .put("end_time", record.endTime.toString())
            .put("value_num", Duration.between(record.startTime, record.endTime).toMinutes() / 60.0)
            .put("value_json", JSObject().put("unit", "hours").put("stages", stages)
                .put("modified_at", record.metadata.lastModifiedTime.toString()))
    }
}
