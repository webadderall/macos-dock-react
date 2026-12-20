import AppKit
import ApplicationServices
import Foundation

private struct Bounds: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    init(_ rect: CGRect) {
        x = rect.minX
        y = rect.minY
        width = rect.width
        height = rect.height
    }
}

private enum TileKind: String, Encodable {
    case app, folder, trash, separator, other

    init(subrole: String) {
        switch subrole {
        case "AXApplicationDockItem": self = .app
        case "AXFolderDockItem": self = .folder
        case "AXTrashDockItem": self = .trash
        case "AXSeparatorDockItem": self = .separator
        default: self = .other
        }
    }
}

private struct Tile: Encodable {
    let id: String
    let label: String?
    let kind: TileKind
    let subrole: String
    let icon: String?
    let running: Bool?
    let badge: String?
    let hitBounds: Bounds
}

private struct Settings: Encodable {
    let tileSize: Double?
    let magnification: Bool?
    let largeSize: Double?
    let orientation: String?
    let autohide: Bool?
    let autohideTimeModifier: Double?
    let autohideDelay: Double?
    let showProcessIndicators: Bool?
    let trashFull: Bool?
}

private struct Manifest: Encodable {
    let source: String
    let macOSBuild: String?
    let settings: Settings
    let hitBounds: Bounds
    let items: [Tile]
    let trashResources: [String: String]
}

private enum ExportError: LocalizedError {
    case accessibilityPermission
    case attribute(String, AXError)
    case missingDockList
    case missingBounds(Int?)

    var errorDescription: String? {
        switch self {
        case .accessibilityPermission:
            "Accessibility access is required to read the live Dock. Grant it to the host running this command."
        case let .attribute(name, status):
            "The Dock returned accessibility error \(status.rawValue) for \(name)."
        case .missingDockList:
            "The running macOS Dock did not expose its list of tiles."
        case let .missingBounds(index):
            index.map { "The Dock did not expose hit bounds for tile \($0)." }
                ?? "The Dock did not expose its list hit bounds."
        }
    }
}

private func argument(_ name: String, default defaultValue: String) -> String {
    let args = CommandLine.arguments
    guard let index = args.firstIndex(of: name), args.indices.contains(index + 1) else {
        return defaultValue
    }
    return args[index + 1]
}

private func attribute(_ name: String, of element: AXUIElement) throws -> CFTypeRef? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    switch status {
    case .success: return value
    case .noValue, .attributeUnsupported: return nil
    default: throw ExportError.attribute(name, status)
    }
}

private func bounds(of element: AXUIElement, index: Int? = nil) throws -> Bounds {
    guard let raw = try attribute("AXFrame", of: element), CFGetTypeID(raw) == AXValueGetTypeID()
    else { throw ExportError.missingBounds(index) }

    // CFGetTypeID above confirms the bridged Core Foundation type.
    let value = raw as! AXValue
    var rect = CGRect.zero
    guard AXValueGetValue(value, .cgRect, &rect), !rect.isEmpty, rect.isFinite else {
        throw ExportError.missingBounds(index)
    }
    return Bounds(rect)
}

private func tileFileURL(_ raw: CFTypeRef?) -> URL? {
    if let url = raw as? URL, url.isFileURL {
        return url
    }
    guard let string = raw as? String, let url = URL(string: string), url.isFileURL else {
        return nil
    }
    return url
}

private func writeWorkspaceIcon(for url: URL, to directory: URL, as name: String) throws -> String? {
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    let image = NSWorkspace.shared.icon(forFile: url.path)
    image.size = NSSize(width: 256, height: 256)
    guard let tiff = image.tiffRepresentation,
          let bitmap = NSBitmapImageRep(data: tiff),
          let png = bitmap.representation(using: .png, properties: [:]) else { return nil }

    try png.write(to: directory.appendingPathComponent(name), options: .atomic)
    return "/dock-icons/" + name
}

private func exportDock() throws {
    guard AXIsProcessTrusted() else { throw ExportError.accessibilityPermission }
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first,
          let children = try attribute("AXChildren", of: AXUIElementCreateApplication(dock.processIdentifier)) as? [AXUIElement],
          let list = try children.first(where: { try attribute("AXRole", of: $0) as? String == "AXList" }),
          let rows = try attribute("AXChildren", of: list) as? [AXUIElement],
          !rows.isEmpty
    else { throw ExportError.missingDockList }

    let listBounds = try bounds(of: list)
    let prefs = UserDefaults.standard.persistentDomain(forName: "com.apple.dock") ?? [:]
    let trashFull = prefs["trash-full"] as? Bool
    let settings = Settings(
        tileSize: (prefs["tilesize"] as? NSNumber)?.doubleValue,
        magnification: prefs["magnification"] as? Bool,
        largeSize: (prefs["largesize"] as? NSNumber)?.doubleValue,
        orientation: prefs["orientation"] as? String,
        autohide: prefs["autohide"] as? Bool,
        autohideTimeModifier: (prefs["autohide-time-modifier"] as? NSNumber)?.doubleValue,
        autohideDelay: (prefs["autohide-delay"] as? NSNumber)?.doubleValue,
        showProcessIndicators: prefs["show-process-indicators"] as? Bool,
        trashFull: trashFull
    )
    let icons = URL(fileURLWithPath: argument("--icons", default: "public/dock-icons"), isDirectory: true)
    let output = URL(fileURLWithPath: argument("--output", default: "public/dock-state.json"))
    try FileManager.default.createDirectory(at: icons, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)

    // DOCKTrashTile's render method refers to separate raster, glass, and SDF variants.
    let resourceDirectory = URL(fileURLWithPath: "/System/Library/CoreServices/Dock.app/Contents/Resources")
    let resourceNames = [
        "trashfull@2x.png", "trashfull2@2x.png", "trashempty@2x.png", "trashempty2@2x.png",
        "s-trashfull@2x.png", "s-trashfull2@2x.png", "s-trashempty@2x.png", "s-trashempty2@2x.png",
        "s-trashfull-background@2x.png", "s-trashfull-foreground@2x.png", "s-trashfull-foreground2@2x.png",
        "s-trashfull-clear@2x.png", "s-trashfull-clear2@2x.png", "s-trashempty-sdf.png",
    ]
    var trashResources: [String: String] = [:]
    for name in resourceNames {
        let resource = resourceDirectory.appendingPathComponent(name)
        guard FileManager.default.fileExists(atPath: resource.path) else { continue }
        try Data(contentsOf: resource).write(to: icons.appendingPathComponent(name), options: .atomic)
        trashResources[name] = "/dock-icons/" + name
    }

    let items = try rows.enumerated().map { index, row in
        let subrole = try attribute("AXSubrole", of: row) as? String ?? ""
        let kind = TileKind(subrole: subrole)
        let label = try attribute("AXTitle", of: row) as? String
        let badge = try attribute("AXStatusLabel", of: row) as? String
        let running = try attribute("AXIsApplicationRunning", of: row) as? Bool
        let url = try tileFileURL(attribute("AXURL", of: row))
        let icon: String? = if kind == .app, let url {
            try writeWorkspaceIcon(for: url, to: icons, as: "tile-\(index).png")
        } else {
            nil
        }
        return Tile(
            id: "tile-\(index)", label: label, kind: kind, subrole: subrole, icon: icon,
            running: running, badge: badge, hitBounds: try bounds(of: row, index: index)
        )
    }
    let systemVersionURL = URL(fileURLWithPath: "/System/Library/CoreServices/SystemVersion.plist")
    let systemVersionData = try Data(contentsOf: systemVersionURL)
    let systemVersion = try PropertyListSerialization.propertyList(from: systemVersionData, format: nil) as? [String: Any]
    let manifest = Manifest(
        source: "macOS Dock accessibility",
        macOSBuild: systemVersion?["ProductBuildVersion"] as? String,
        settings: settings, hitBounds: listBounds, items: items, trashResources: trashResources
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    try encoder.encode(manifest).write(to: output, options: .atomic)
    print("Exported \(items.count) live Dock entries to \(output.path)")
}

private extension CGRect {
    var isFinite: Bool {
        [origin.x, origin.y, size.width, size.height].allSatisfy(\.isFinite)
    }
}

do {
    try exportDock()
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(EXIT_FAILURE)
}
