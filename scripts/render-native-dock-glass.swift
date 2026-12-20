import AppKit
import Foundation
import ImageIO
import Metal
import QuartzCore
import UniformTypeIdentifiers

struct RenderFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

enum ReplayPass: String {
    case complete, separators = "--separators", glass = "--glass-only", background = "--background-only"
}

func readShelf(from archive: URL, pass: ReplayPass) throws -> CALayer {
    let designLibrary = "/System/Library/PrivateFrameworks/DesignLibrary.framework/Versions/A/DesignLibrary"
    guard dlopen(designLibrary, RTLD_NOW | RTLD_GLOBAL) != nil else {
        throw RenderFailure("Could not load the native Dock filter classes.")
    }

    // Only open trusted local archives created by the installed Dock.
    let decoder = try NSKeyedUnarchiver(forReadingFrom: Data(contentsOf: archive))
    decoder.requiresSecureCoding = false
    defer { decoder.finishDecoding() }
    guard let top = decoder.decodeObject(forKey: "root") as? [String: Any],
          let dock = top["rootLayer"] as? CALayer,
          let shelf = dock.sublayers?.first(where: { candidate in
              (candidate.sublayers ?? []).contains { container in
                  (container.sublayers ?? []).contains { child in
                      String(describing: type(of: child)) == "CABackdropLayer"
                      && child.value(forKey: "groupName") as? String == "dock-bar"
                  }
              }
          })
    else { throw RenderFailure("The archive has no native Dock shelf.") }

    // The exported profile is the 31-point bottom Dock while fully hidden.
    // Its 50-point autohide travel was recovered from DockBar.
    guard shelf.bounds.height == 45, shelf.position.y == -22.5 else {
        throw RenderFailure("The archive does not match the verified bottom Dock profile.")
    }
    shelf.removeFromSuperlayer()
    shelf.position.y += 50
    let separators = (shelf.sublayers ?? []).filter { $0.compositingFilter as? String == "plusD" }
    guard separators.count == 2 else {
        throw RenderFailure("The archive does not contain the expected Dock dividers.")
    }
    if pass == .separators { shelf.sublayers = separators }
    if pass == .glass { separators.forEach { $0.removeFromSuperlayer() } }
    if pass == .background {
        guard let floor = shelf.sublayers?.first(where: { layer in
            (layer.sublayers ?? []).contains { String(describing: type(of: $0)) == "CABackdropLayer" }
        }), let backdrop = floor.sublayers?.first(where: { String(describing: type(of: $0)) == "CABackdropLayer" })
        else { throw RenderFailure("The archive lacks the Dock's glass backdrop.") }
        floor.sublayers = [backdrop]
        shelf.sublayers = [floor]
    }
    return shelf
}

@MainActor
func replay(_ backdrop: CGImage, archive: URL, display: CGRect, pass: ReplayPass) throws -> CGImage {
    let width = backdrop.width
    let height = backdrop.height
    let scale = CGFloat(width) / display.width
    guard scale == 1 || scale == 2, CGFloat(height) == display.height * scale else {
        let twoX = "\(Int(display.width * 2))×\(Int(display.height * 2))"
        throw RenderFailure("Supply a full display PNG at \(Int(display.width))×\(Int(display.height)) or \(twoX).")
    }
    guard let space = backdrop.colorSpace, space.model == .rgb, backdrop.bitsPerComponent == 8 else {
        throw RenderFailure("Supply an 8-bit RGB PNG with an RGB color space.")
    }
    guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
        throw RenderFailure("Metal is unavailable.")
    }
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(
        pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false
    )
    descriptor.storageMode = .private
    descriptor.usage = [.renderTarget, .shaderRead, .shaderWrite]
    let rowBytes = width * 4
    guard let texture = device.makeTexture(descriptor: descriptor),
          let readback = device.makeBuffer(length: rowBytes * height, options: .storageModeShared)
    else { throw RenderFailure("Could not allocate Metal render buffers.") }

    let pixelBounds = CGRect(x: 0, y: 0, width: width, height: height)
    let logicalBounds = CGRect(origin: .zero, size: display.size)
    let renderer = CARenderer(mtlTexture: texture, options: [
        kCARendererColorSpace: space, kCARendererMetalCommandQueue: queue,
    ])
    renderer.bounds = pixelBounds

    let shelf = try readShelf(from: archive, pass: pass)
    guard shelf.position.x == display.width / 2 else {
        throw RenderFailure("The current display width differs from the archived Dock.")
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let root = CALayer()
    root.frame = pixelBounds
    let desktop = CALayer()
    desktop.bounds = logicalBounds
    desktop.anchorPoint = .zero
    desktop.position = .zero
    desktop.setAffineTransform(CGAffineTransform(scaleX: scale, y: scale))
    let content = CALayer()
    content.frame = logicalBounds
    content.contentsScale = scale
    content.contents = backdrop
    desktop.addSublayer(content)
    desktop.addSublayer(shelf)
    root.addSublayer(desktop)
    CATransaction.commit()
    renderer.layer = root
    CATransaction.flush()

    for _ in 0..<2 {
        renderer.beginFrame(atTime: CACurrentMediaTime(), timeStamp: nil)
        renderer.addUpdate(pixelBounds)
        renderer.render()
        renderer.endFrame()
    }

    guard let command = queue.makeCommandBuffer(), let blit = command.makeBlitCommandEncoder() else {
        throw RenderFailure("Could not read the rendered texture.")
    }
    blit.copy(
        from: texture, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(),
        sourceSize: MTLSize(width: width, height: height, depth: 1),
        to: readback, destinationOffset: 0, destinationBytesPerRow: rowBytes,
        destinationBytesPerImage: rowBytes * height
    )
    blit.endEncoding()
    command.commit()
    command.waitUntilCompleted()
    if let error = command.error { throw error }
    if let directory = ProcessInfo.processInfo.environment["DOCK_TRACE_SYNTHETIC_STAGES"],
       let address = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "dockTraceCopySyntheticStages") {
        typealias CopyStages = @convention(c) (UnsafeRawPointer, UnsafePointer<CChar>) -> Void
        let copyStages = unsafeBitCast(address, to: CopyStages.self)
        directory.withCString { path in copyStages(Unmanaged.passUnretained(queue as AnyObject).toOpaque(), path) }
    }

    // CARenderer's Metal target stores rows in its bottom-left coordinate
    // order. PNG scanlines start at the top of the frame.
    let source = UnsafeRawBufferPointer(start: readback.contents(), count: readback.length)
    var pngRows = Data(capacity: source.count)
    for y in (0..<height).reversed() {
        pngRows.append(contentsOf: source[(y * rowBytes)..<((y + 1) * rowBytes)])
    }
    guard let provider = CGDataProvider(data: pngRows as CFData),
          let image = CGImage(
              width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
              bytesPerRow: rowBytes, space: space,
              bitmapInfo: [.byteOrder32Little, CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue)],
              provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
          )
    else { throw RenderFailure("Could not create the rendered frame.") }
    return image
}

@MainActor
func main() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    guard let path = args.first, args.count <= 2,
          let pass = args.count == 2 ? ReplayPass(rawValue: args[1]) : .complete
    else {
        throw RenderFailure("Usage: render-native-dock-glass /path/to/local-DockLayerDump.caar [--separators|--glass-only|--background-only] < frame.png > rendered.png")
    }
    let systemVersion = URL(fileURLWithPath: "/System/Library/CoreServices/SystemVersion.plist")
    let version = try PropertyListSerialization.propertyList(
        from: Data(contentsOf: systemVersion), format: nil
    ) as? [String: Any]
    guard version?["ProductBuildVersion"] as? String == "26B5091g" else {
        throw RenderFailure("This Dock glass export requires macOS build 26B5091g.")
    }
    _ = NSApplication.shared
    let capture = URL(fileURLWithPath: path)
    let png = FileHandle.standardInput.readDataToEndOfFile()
    guard let source = CGImageSourceCreateWithData(png as CFData, nil),
          CGImageSourceGetType(source) as String? == UTType.png.identifier,
          let background = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { throw RenderFailure("Provide a valid PNG frame on standard input.") }
    let image = try replay(
        background, archive: capture, display: CGDisplayBounds(CGMainDisplayID()), pass: pass
    )
    let output = NSMutableData()
    guard let writer = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else {
        throw RenderFailure("Could not start the PNG encoder.")
    }
    CGImageDestinationAddImage(writer, image, nil)
    guard CGImageDestinationFinalize(writer) else {
        throw RenderFailure("Could not encode the rendered frame.")
    }
    try FileHandle.standardOutput.write(contentsOf: output as Data)
}

do {
    try main()
} catch {
    FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
    exit(EXIT_FAILURE)
}
