package expo.modules.karabozdevice

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KarabozDeviceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KarabozDevice")

    AsyncFunction("verifyModelFileSha256") { localPath: String, expectedSha256: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android application context is unavailable")
      val root = context.filesDir.canonicalFile
      val file = File(localPath.removePrefix("file://")).canonicalFile
      if (!file.path.startsWith(root.path + File.separator) || !file.isFile) {
        throw IllegalArgumentException("Model file must be inside Guftin app-private storage")
      }
      if (!expectedSha256.matches(Regex("^[a-fA-F0-9]{64}$"))) {
        throw IllegalArgumentException("Expected SHA-256 must contain 64 hexadecimal characters")
      }
      val digest = MessageDigest.getInstance("SHA-256")
      FileInputStream(file).use { stream ->
        val buffer = ByteArray(1024 * 1024)
        while (true) {
          val count = stream.read(buffer)
          if (count < 0) break
          digest.update(buffer, 0, count)
        }
      }
      digest.digest().joinToString("") { byte -> (byte.toInt() and 0xff).toString(16).padStart(2, '0') }.equals(expectedSha256, ignoreCase = true)
    }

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
