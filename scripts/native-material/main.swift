import Foundation
import SwiftUI

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(EXIT_FAILURE)
}

func allocate(_ type: Any.Type) -> UnsafeMutableRawPointer {
    func storage<T>(_: T.Type) -> UnsafeMutableRawPointer {
        .allocate(byteCount: MemoryLayout<T>.stride, alignment: MemoryLayout<T>.alignment)
    }
    return _openExistential(type, do: storage)
}

func reflect(_ type: Any.Type, at pointer: UnsafeRawPointer) -> Any {
    func load<T>(_: T.Type) -> Any { pointer.assumingMemoryBound(to: T.self).pointee }
    return _openExistential(type, do: load)
}

func reflectArray(_ type: Any.Type, at pointer: UnsafeRawPointer) -> Any {
    func load<T>(_: T.Type) -> Any { pointer.assumingMemoryBound(to: [T].self).pointee }
    return _openExistential(type, do: load)
}

func nativeType(_ mangled: String) -> Any.Type {
    guard let type = _typeByName(mangled) else { fail("Cannot resolve Swift type \(mangled)") }
    return type
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.count == 2,
      ["light", "dark"].contains(arguments[0]),
      ["adaptive", "nonadaptive"].contains(arguments[1])
else { fail("Usage: read-native-dock-material <light|dark> <adaptive|nonadaptive>") }

#if !arch(arm64)
fail("This probe requires Apple silicon.")
#endif
let versionURL = URL(fileURLWithPath: "/System/Library/CoreServices/SystemVersion.plist")
let version = try PropertyListSerialization.propertyList(from: Data(contentsOf: versionURL), format: nil)
guard (version as? [String: Any])?["ProductBuildVersion"] as? String == "26B5091g" else {
    fail("The private Swift ABI of this probe was verified on build 26B5091g.")
}

let library = "/System/Library/PrivateFrameworks/DesignLibrary.framework/Versions/A/DesignLibrary"
guard dlopen(library, RTLD_NOW | RTLD_GLOBAL) != nil else { fail("Could not load DesignLibrary.") }

// These native Swift values live for the duration of this isolated process.
// Their storage and ownership follow the private ABI of the specified build.
let configurationType = nativeType("13DesignLibrary21GlassMaterialProviderV13ConfigurationV")
let original = allocate(configurationType)
resolve_dock_configuration(original)

// Dock 0x100117a48–0x100117a74 loads the dock preset and sets Size.medium.
// Size has a CGSize payload plus a discriminator for its empty cases.
let sizeType = nativeType("13DesignLibrary21GlassMaterialProviderV4SizeO")
let size = allocate(sizeType)
let mediumTag = medium_dock_size_tag()
guard mediumTag > 0, mediumTag <= 4 else { fail("Unexpected native size enum tag.") }
size.initializeMemory(as: UInt8.self, repeating: 0, count: 17)
size.storeBytes(of: UInt8(mediumTag - 1), as: UInt8.self)
size.storeBytes(of: UInt8(1), toByteOffset: 16, as: UInt8.self)
guard String(describing: reflect(sizeType, at: size)) == "medium" else {
    fail("The installed medium-size enum encoding differs.")
}
set_dock_size(original, size)
size.deallocate()

let configuration: UnsafeMutableRawPointer
if arguments[1] == "nonadaptive" {
    configuration = allocate(configurationType)
    disable_dock_adaptation(configuration, original)
} else {
    configuration = original
}

print("macOS 26B5091g. Dock medium preset in \(arguments[0]) appearance, \(arguments[1]).")
dump(reflect(configurationType, at: configuration), maxDepth: 4, maxItems: 100)

let provider = allocate(nativeType("13DesignLibrary21GlassMaterialProviderV"))
initialize_dock_provider(provider, configuration)
let context = allocate(nativeType("7SwiftUI8MaterialVAAE7ContextV"))
var values = EnvironmentValues()
values.colorScheme = arguments[0] == "dark" ? .dark : .light
let environment = UnsafeMutablePointer<EnvironmentValues>.allocate(capacity: 1)
environment.initialize(to: values)
initialize_material_context(context, environment)

var layers = resolve_dock_layers(context, provider)
guard layers != nil else { fail("The provider returned no layer array.") }
let layerType = nativeType("7SwiftUI8MaterialVAAE5LayerV")
_ = withUnsafePointer(to: &layers) {
    dump(reflectArray(layerType, at: $0), maxDepth: 8, maxItems: 300)
}
