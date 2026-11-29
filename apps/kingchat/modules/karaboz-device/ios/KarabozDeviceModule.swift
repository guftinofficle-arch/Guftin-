import ExpoModulesCore
import Foundation
import os
import Metal\nimport CryptoKit

public class KarabozDeviceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KarabozDevice")

    AsyncFunction("verifyModelFileSha256") { (localPath: String, expectedSha256: String) throws -> Bool in\n      guard expectedSha256.range(of: "^[a-fA-F0-9]{64}$", options: .regularExpression) != nil else {\n        throw NSError(domain: "KarabozDevice", code: 2, userInfo: [NSLocalizedDescriptionKey: "Expected SHA-256 must contain 64 hexadecimal characters"])\n      }\n      let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].standardizedFileURL.path + "/"\n      let path = localPath.hasPrefix("file://") ? String(localPath.dropFirst(7)) : localPath\n      let url = URL(fileURLWithPath: path).standardizedFileURL\n      guard url.path.hasPrefix(root), FileManager.default.fileExists(atPath: url.path) else {\n        throw NSError(domain: "KarabozDevice", code: 3, userInfo: [NSLocalizedDescriptionKey: "Model file must be inside Guftin app-private storage"])\n      }\n      let handle = try FileHandle(forReadingFrom: url)\n      defer { try? handle.close() }\n      var hasher = SHA256()\n      while autoreleasepool(invoking: {\n        let chunk = try? handle.read(upToCount: 1024 * 1024)\n        if let chunk, !chunk.isEmpty { hasher.update(data: chunk); return true }\n        return false\n      }) {}\n      let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()\n      return digest.caseInsensitiveCompare(expectedSha256) == .orderedSame\n    }\n\n    AsyncFunction("getRuntimeInfo") { () -> [String: Any] in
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
