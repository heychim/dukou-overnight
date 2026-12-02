package app.dukou.mobile

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking

internal object HealthSleepSync {
    private const val WORK = "health_connect_sleep_sync"
    private fun prefs(context: Context) = context.getSharedPreferences(WORK, Context.MODE_PRIVATE)
    fun backgroundSupported(client: HealthConnectClient) = client.features.getFeatureStatus(
        HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    fun sleepPermission() = HealthPermission.getReadPermission(SleepSessionRecord::class)
    fun gateway(context: Context): String = prefs(context).getString("gateway", "") ?: ""

    private fun token(context: Context, url: String): String =
        (context.applicationContext as? NightHealthAccess)?.tokenForNightGateway(url).orEmpty()

    suspend fun configure(context: Context, gatewayUrl: String) {
        val url = runCatching { app.dukou.mobile.night.NightSync.origin(gatewayUrl.trim()) }.getOrDefault("")
        // Unsupported background destinations must not disable existing foreground reads.
        if (gatewayUrl.isNotBlank() && url.isEmpty()) prefs(context).edit().putString("error", "invalid_health_gateway").apply()
        prefs(context).edit().putString("gateway", url).apply()
        reconcile(context)
    }

    suspend fun reconcile(context: Context): JSObject {
        val supported = HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
        val client = if (supported) HealthConnectClient.getOrCreate(context) else null
        val granted = client?.permissionController?.getGrantedPermissions() ?: emptySet()
        val background = client != null && backgroundSupported(client)
        val allowed = granted.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND)
        val url = gateway(context)
        val configured = background && allowed && granted.contains(sleepPermission()) &&
            url.isNotEmpty() && token(context, url).isNotEmpty()
        val manager = WorkManager.getInstance(context)
        if (configured) {
            val work = PeriodicWorkRequest.Builder(HealthSleepSyncWorker::class.java, 15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
            manager.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, work)
        } else manager.cancelUniqueWork(WORK)
        return JSObject().put("supported", background).put("granted", allowed).put("configured", configured)
            .put("lastSyncTime", prefs(context).getString("last_sync", ""))
            .put("error", prefs(context).getString("error", ""))
    }

    suspend fun run(context: Context, stopped: () -> Boolean) {
        val url = gateway(context)
        val credential = token(context, url)
        if (url.isEmpty() || credential.isEmpty() || stopped()) return
        val observed = Instant.now()
        val supported = HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
        val client = if (supported) HealthConnectClient.getOrCreate(context) else null
        val granted = client?.permissionController?.getGrantedPermissions() ?: emptySet()
        val readable = granted.contains(sleepPermission())
        val records = JSArray()
        if (readable) {
            if (client == null || !backgroundSupported(client) ||
                !granted.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND)) return
            HealthSleepRecords.read(client, observed.minus(Duration.ofDays(7)), observed).forEach(records::put)
            val latest = client.permissionController.getGrantedPermissions()
            if (!latest.contains(sleepPermission()) || !latest.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND)) return
        }
        if (stopped() || gateway(context) != url || token(context, url) != credential) return
        val body = JSObject().put("records", records).put("sleep_source",
            JSObject().put("readable", readable).put("observed_at", observed.toString()))
        app.dukou.mobile.night.NightSync.syncHealth(url, credential, body.toString())
        prefs(context).edit().putString("last_sync", Instant.now().toString()).putString("error", "").apply()
    }

    fun failed(context: Context) { prefs(context).edit().putString("error", "background_sync_failed").apply() }
}

class HealthSleepSyncWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    override fun doWork(): Result = runBlocking {
        try { HealthSleepSync.run(applicationContext) { isStopped }; Result.success() }
        catch (_: Exception) { HealthSleepSync.failed(applicationContext); Result.failure() }
    }
}
