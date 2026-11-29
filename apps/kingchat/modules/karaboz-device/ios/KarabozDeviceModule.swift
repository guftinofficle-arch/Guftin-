import ExpoModulesCore
import Foundation
import os
import Metal

public class KarabozDeviceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KarabozDevice")

    AsyncFunction("getRuntimeInfo") { () -> [String: Any] in
      let availableBytes = os_proc_available_memory()
      let thermal: String

      switch ProcessInfo.processInfo.thermalState {
      case .nominal:
        thermal = "nominal"
      case .fair:
        thermal = "fair"
      case .serious:
        thermal = "serious"
      case .critical:
        thermal = "critical"
      @unknown default:
        thermal = "unknown"
      }

      return [
        "availableMemoryMB": Double(availableBytes) / (1024.0 * 1024.0),
        "lowMemory": availableBytes < (256 * 1024 * 1024),
        "thermalState": thermal,
        "isLowRamDevice": false,
        "supportedAbis": [],
        "acceleratedInferenceAvailable": MTLCreateSystemDefaultDevice() != nil
      ]
    }
  }
}
