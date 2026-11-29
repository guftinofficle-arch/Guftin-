package expo.modules.karabozdevice

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KarabozDeviceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KarabozDevice")

    AsyncFunction("getRuntimeInfo") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android application context is unavailable")

      val activityManager =
        context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val memoryInfo = ActivityManager.MemoryInfo()
      activityManager.getMemoryInfo(memoryInfo)

      val powerManager =
        context.getSystemService(Context.POWER_SERVICE) as? PowerManager

      val thermalState = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && powerManager != null) {
        when (powerManager.currentThermalStatus) {
          PowerManager.THERMAL_STATUS_NONE,
          PowerManager.THERMAL_STATUS_LIGHT -> "nominal"
          PowerManager.THERMAL_STATUS_MODERATE -> "fair"
          PowerManager.THERMAL_STATUS_SEVERE -> "serious"
          PowerManager.THERMAL_STATUS_CRITICAL,
          PowerManager.THERMAL_STATUS_EMERGENCY,
          PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
          else -> "unknown"
        }
      } else {
        "unknown"
      }

      mapOf(
        "availableMemoryMB" to (memoryInfo.availMem.toDouble() / (1024.0 * 1024.0)),
        "lowMemory" to memoryInfo.lowMemory,
        "thermalState" to thermalState,
        "isLowRamDevice" to activityManager.isLowRamDevice,
        "supportedAbis" to Build.SUPPORTED_ABIS.toList(),
        "acceleratedInferenceAvailable" to false
      )
    }
  }
}
