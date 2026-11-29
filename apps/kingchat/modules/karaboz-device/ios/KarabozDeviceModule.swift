import ExpoModulesCore
import Foundation
import os
import Metal
import CryptoKit

public class KarabozDeviceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KarabozDevice")

    AsyncFunction("verifyModelFileSha256") { (localPath: String, expectedSha256: String) throws -> Bool in
      guard expectedSha256.range(of: "^[a-fA-F0-9]{64}$", options: .regularExpression) != nil else {
        throw NSError(domain: "KarabozDevice", code: 2, userInfo: [NSLocalizedDescriptionKey: "Expected SHA-256 must contain 64 hexadecimal characters"])
      }
      let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].standardizedFileURL.path + "/"
      let path = localPath.hasPrefix("file://") ? String(localPath.dropFirst(7)) : localPath
      let url = URL(fileURLWithPath: path).standardizedFileURL
      guard url.path.hasPrefix(root), FileManager.default.fileExists(atPath: url.path) else {
        throw NSError(domain: "KarabozDevice", code: 3, userInfo: [NSLocalizedDescriptionKey: "Model file must be inside Guftin app-private storage"])
      }
      let handle = try FileHandle(forReadingFrom: url)
      defer { try? handle.close() }
      var hasher = SHA256()
      while autoreleasepool(invoking: {
        let chunk = try? handle.read(upToCount: 1024 * 1024)
        if let chunk, !chunk.isEmpty { hasher.update(data: chunk); return true }
        return false
      }) {}
      let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
      return digest.caseInsensitiveCompare(expectedSha256) == .orderedSame
    }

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
