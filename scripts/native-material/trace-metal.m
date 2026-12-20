#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <objc/runtime.h>

typedef id (*MakePipeline)(id, SEL, MTLRenderPipelineDescriptor *, NSError **);
typedef id (*MakeReflectedPipeline)(id, SEL, MTLRenderPipelineDescriptor *, MTLPipelineOption,
                                    MTLRenderPipelineReflection **, NSError **);
typedef void (*BindPipeline)(id, SEL, id<MTLRenderPipelineState>);
typedef void (*BindBytes)(id, SEL, const void *, NSUInteger, NSUInteger);
typedef void (*BindTexture)(id, SEL, id<MTLTexture>, NSUInteger);
typedef void (*BindBuffer)(id, SEL, id<MTLBuffer>, NSUInteger, NSUInteger);
typedef void (*BindOffset)(id, SEL, NSUInteger, NSUInteger);
typedef void (*Draw)(id, SEL, MTLPrimitiveType, NSUInteger, NSUInteger);
typedef void (*DrawRepeated)(id, SEL, MTLPrimitiveType, NSUInteger, NSUInteger, NSUInteger);
typedef void (*DrawInstances)(id, SEL, MTLPrimitiveType, NSUInteger, NSUInteger, NSUInteger, NSUInteger);
typedef void (*DrawIndexed)(id, SEL, MTLPrimitiveType, NSUInteger, MTLIndexType, id<MTLBuffer>, NSUInteger);
typedef void (*DrawIndexedRepeated)(id, SEL, MTLPrimitiveType, NSUInteger, MTLIndexType, id<MTLBuffer>,
                                    NSUInteger, NSUInteger);
typedef void (*DrawIndexedInstances)(id, SEL, MTLPrimitiveType, NSUInteger, MTLIndexType, id<MTLBuffer>,
                                     NSUInteger, NSUInteger, NSInteger, NSUInteger);
typedef id (*MakeEncoder)(id, SEL, MTLRenderPassDescriptor *);

static MakePipeline makePipeline;
static MakeReflectedPipeline makeReflectedPipeline;
static BindPipeline bindPipeline;
static BindBytes bindVertexBytes;
static BindBytes bindFragmentBytes;
static BindTexture bindFragmentTexture;
static BindBuffer bindVertexBuffer;
static BindBuffer bindFragmentBuffer;
static BindOffset bindVertexOffset;
static BindOffset bindFragmentOffset;
static Draw drawPrimitives;
static DrawRepeated drawRepeatedPrimitives;
static DrawInstances drawInstancedPrimitives;
static DrawIndexed drawIndexedPrimitives;
static DrawIndexedRepeated drawIndexedRepeatedPrimitives;
static DrawIndexedInstances drawIndexedInstancedPrimitives;
static MakeEncoder makeEncoder;
static char shaderNameKey, bindingStateKey, textureIDKey;
static NSUInteger nextTextureID;
static id<MTLTexture> stageCroppedInput;
static id<MTLTexture> stageBackdrop;
static id<MTLTexture> stageShelf;

static BOOL tracesGeometry(NSString *shader) {
    return [shader isEqualToString:@"glass_background_sdf_cr_lph"]
        || [shader isEqualToString:@"TimgA2Xhfc_Isrc"]
        || [shader hasPrefix:@"TdkfBvcm"];
}

static id trackPipeline(id pipeline, MTLRenderPipelineDescriptor *descriptor) {
    if (pipeline) objc_setAssociatedObject(pipeline, &shaderNameKey, descriptor.fragmentFunction.name,
                                           OBJC_ASSOCIATION_COPY_NONATOMIC);
    return pipeline;
}

static void traceDescriptor(MTLRenderPipelineDescriptor *descriptor) {
    const char *fragment = descriptor.fragmentFunction.name.UTF8String;
    if (!fragment) return;
    MTLRenderPipelineColorAttachmentDescriptor *color = descriptor.colorAttachments[0];
    fprintf(stderr, "pipeline %s vertex=%s format=%lu blend=%d rgb=%lu,%lu,%lu alpha=%lu,%lu,%lu\n",
            fragment, descriptor.vertexFunction.name.UTF8String ?: "-",
            (unsigned long)color.pixelFormat, color.blendingEnabled,
            (unsigned long)color.rgbBlendOperation, (unsigned long)color.sourceRGBBlendFactor,
            (unsigned long)color.destinationRGBBlendFactor,
            (unsigned long)color.alphaBlendOperation, (unsigned long)color.sourceAlphaBlendFactor,
            (unsigned long)color.destinationAlphaBlendFactor);
    if (tracesGeometry(descriptor.fragmentFunction.name)) {
        for (NSUInteger attribute = 0; attribute < 8; attribute++) {
            MTLVertexAttributeDescriptor *layout = descriptor.vertexDescriptor.attributes[attribute];
            if (layout.format == MTLVertexFormatInvalid) continue;
            fprintf(stderr, "attribute %lu buffer=%lu offset=%lu stride=%lu format=%lu\n",
                (unsigned long)attribute, (unsigned long)layout.bufferIndex, (unsigned long)layout.offset,
                (unsigned long)descriptor.vertexDescriptor.layouts[layout.bufferIndex].stride,
                (unsigned long)layout.format);
        }
    }
}

static void archiveHighlight(id<MTLDevice> device, MTLRenderPipelineDescriptor *descriptor) {
    NSString *name = descriptor.fragmentFunction.name;
    if (![name hasPrefix:@"TdkfBvcmA3Xhfc"]) return;
    NSString *directory = NSProcessInfo.processInfo.environment[@"DOCK_ARCHIVE_HIGHLIGHTS"];
    if (!directory) return;
    NSURL *destination = [NSURL fileURLWithPath:[directory stringByAppendingPathComponent:
        [name stringByAppendingString:@".metallib"]]];
    if ([NSFileManager.defaultManager fileExistsAtPath:destination.path]) return;
    NSError *error = nil;
    id<MTLBinaryArchive> archive = [device newBinaryArchiveWithDescriptor:[MTLBinaryArchiveDescriptor new] error:&error];
    if (![archive addRenderPipelineFunctionsWithDescriptor:descriptor error:&error] ||
        ![archive serializeToURL:destination error:&error]) {
        fprintf(stderr, "highlight archive error %s\n", error.localizedDescription.UTF8String);
    }
}

static id tracedPipeline(id self, SEL selector, MTLRenderPipelineDescriptor *descriptor, NSError **error) {
    traceDescriptor(descriptor);
    archiveHighlight(self, descriptor);
    return trackPipeline(makePipeline(self, selector, descriptor, error), descriptor);
}

static id tracedReflectedPipeline(id self, SEL selector, MTLRenderPipelineDescriptor *descriptor,
                                  MTLPipelineOption options, MTLRenderPipelineReflection **reflection,
                                  NSError **error) {
    traceDescriptor(descriptor);
    archiveHighlight(self, descriptor);
    return trackPipeline(makeReflectedPipeline(self, selector, descriptor, options, reflection, error),
                         descriptor);
}

@interface DockMetalBindings : NSObject
@property NSString *shader;
@property NSMutableDictionary<NSString *, NSData *> *uniforms;
@property NSMutableDictionary<NSNumber *, NSString *> *textures;
@property NSMutableDictionary<NSString *, id<MTLBuffer>> *buffers;
@property NSMutableDictionary<NSString *, NSNumber *> *offsets;
@property NSString *target;
@property id<MTLTexture> targetTexture;
@property id<MTLTexture> sourceTexture;
@end

@implementation DockMetalBindings
- (instancetype)init {
    if ((self = [super init])) {
        _uniforms = [NSMutableDictionary dictionary];
        _textures = [NSMutableDictionary dictionary];
        _buffers = [NSMutableDictionary dictionary];
        _offsets = [NSMutableDictionary dictionary];
    }
    return self;
}
@end

static DockMetalBindings *bindings(id encoder) {
    DockMetalBindings *state = objc_getAssociatedObject(encoder, &bindingStateKey);
    if (!state) {
        state = [DockMetalBindings new];
        objc_setAssociatedObject(encoder, &bindingStateKey, state, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    return state;
}

static NSString *textureDescription(id<MTLTexture> texture) {
    if (!texture) return @"-";
    id<MTLTexture> base = texture;
    while (base.parentTexture) base = base.parentTexture;
    NSNumber *identifier;
    @synchronized ([DockMetalBindings class]) {
        identifier = objc_getAssociatedObject(base, &textureIDKey);
        if (!identifier) {
            identifier = @(++nextTextureID);
            objc_setAssociatedObject(base, &textureIDKey, identifier, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
    }
    return [NSString stringWithFormat:@"%lux%lu format=%lu levels=%lu id=%lu level=%lu",
        (unsigned long)texture.width, (unsigned long)texture.height, (unsigned long)texture.pixelFormat,
        (unsigned long)texture.mipmapLevelCount, identifier.unsignedLongValue, (unsigned long)texture.parentRelativeLevel];
}

static id tracedEncoder(id self, SEL selector, MTLRenderPassDescriptor *pass) {
    id encoder = makeEncoder(self, selector, pass);
    if (encoder) {
        MTLRenderPassColorAttachmentDescriptor *attachment = pass.colorAttachments[0];
        bindings(encoder).targetTexture = attachment.texture;
        bindings(encoder).target = [NSString stringWithFormat:@"%@ attachment=%lu",
            textureDescription(attachment.texture), (unsigned long)attachment.level];
    }
    return encoder;
}

static void tracedBindPipeline(id self, SEL selector, id<MTLRenderPipelineState> pipeline) {
    bindings(self).shader = objc_getAssociatedObject(pipeline, &shaderNameKey);
    bindPipeline(self, selector, pipeline);
}

static void recordBytes(id encoder, NSString *stage, const void *bytes, NSUInteger length, NSUInteger index) {
    if (bytes && length <= 512) {
        NSString *key = [NSString stringWithFormat:@"%@%lu", stage, (unsigned long)index];
        bindings(encoder).uniforms[key] = [NSData dataWithBytes:bytes length:length];
    }
}

static void tracedVertexBytes(id self, SEL selector, const void *bytes, NSUInteger length, NSUInteger index) {
    recordBytes(self, @"v", bytes, length, index);
    bindVertexBytes(self, selector, bytes, length, index);
}

static void tracedFragmentBytes(id self, SEL selector, const void *bytes, NSUInteger length, NSUInteger index) {
    recordBytes(self, @"f", bytes, length, index);
    bindFragmentBytes(self, selector, bytes, length, index);
}

static void tracedFragmentTexture(id self, SEL selector, id<MTLTexture> texture, NSUInteger index) {
    bindings(self).textures[@(index)] = texture ? textureDescription(texture) : nil;
    if (index == 3) bindings(self).sourceTexture = texture;
    bindFragmentTexture(self, selector, texture, index);
}

static void recordBuffer(id encoder, NSString *stage, id<MTLBuffer> buffer, NSUInteger offset, NSUInteger index) {
    DockMetalBindings *state = bindings(encoder);
    NSString *key = [NSString stringWithFormat:@"%@%lu", stage, (unsigned long)index];
    state.buffers[key] = buffer;
    state.offsets[key] = @(offset);
    [state.uniforms removeObjectForKey:key];
}

static void tracedVertexBuffer(id self, SEL selector, id<MTLBuffer> buffer, NSUInteger offset, NSUInteger index) {
    recordBuffer(self, @"v", buffer, offset, index);
    bindVertexBuffer(self, selector, buffer, offset, index);
}

static void tracedFragmentBuffer(id self, SEL selector, id<MTLBuffer> buffer, NSUInteger offset, NSUInteger index) {
    recordBuffer(self, @"f", buffer, offset, index);
    bindFragmentBuffer(self, selector, buffer, offset, index);
}

static void tracedVertexOffset(id self, SEL selector, NSUInteger offset, NSUInteger index) {
    NSString *key = [NSString stringWithFormat:@"v%lu", (unsigned long)index];
    bindings(self).offsets[key] = @(offset);
    bindVertexOffset(self, selector, offset, index);
}

static void tracedFragmentOffset(id self, SEL selector, NSUInteger offset, NSUInteger index) {
    NSString *key = [NSString stringWithFormat:@"f%lu", (unsigned long)index];
    bindings(self).offsets[key] = @(offset);
    bindFragmentOffset(self, selector, offset, index);
}

static void traceDraw(id encoder, NSUInteger start, NSUInteger count) {
    DockMetalBindings *state = bindings(encoder);
    if (getenv("DOCK_TRACE_SYNTHETIC_STAGES")) {
        if ([state.shader isEqualToString:@"TimgA2Xhfc_Isrc"]) stageCroppedInput = state.targetTexture;
        if ([state.shader isEqualToString:@"glass_background_sdf_cr_lph"]) {
            stageBackdrop = state.sourceTexture;
            stageShelf = state.targetTexture;
        }
    }
    if (state.shader) {
        fprintf(stderr, "draw-target %s %s source0=%s source3=%s\n", state.shader.UTF8String,
            state.target.UTF8String ?: "-", state.textures[@0].UTF8String ?: "-", state.textures[@3].UTF8String ?: "-");
    }
    if (!tracesGeometry(state.shader)) return;
    flockfile(stderr);
    fprintf(stderr, "draw %s start=%lu count=%lu\n", state.shader.UTF8String,
            (unsigned long)start, (unsigned long)count);
    BOOL glass = [state.shader isEqualToString:@"glass_background_sdf_cr_lph"];
    NSDictionary *lengths = glass
        ? @{@"v1": @(count * 48), @"v2": @64, @"f1": @288, @"f6": @2, @"f9": @28}
        : @{@"v1": @768, @"v2": @64, @"v3": @64, @"f0": @512, @"f1": @320, @"f2": @128, @"f3": @128,
            @"f4": @128, @"f5": @96, @"f6": @16, @"f7": @128, @"f8": @128, @"f9": @96,
            @"f10": @256, @"f11": @128, @"f12": @128, @"f13": @128};
    for (NSString *key in [lengths.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
        NSData *uniform = state.uniforms[key];
        id<MTLBuffer> buffer = state.buffers[key];
        NSUInteger length = [lengths[key] unsignedIntegerValue];
        NSUInteger offset = [state.offsets[key] unsignedIntegerValue];
        if (!uniform && buffer && buffer.storageMode == MTLStorageModeShared
            && offset <= buffer.length && length <= buffer.length - offset) {
            uniform = [NSData dataWithBytes:(const uint8_t *)buffer.contents + offset length:length];
        }
        if (!uniform) continue;
        const uint8_t *bytes = uniform.bytes;
        fprintf(stderr, "binding %s length=%lu value=", key.UTF8String, (unsigned long)uniform.length);
        for (NSUInteger index = 0; index < uniform.length; index++) fprintf(stderr, "%02x", bytes[index]);
        fputc('\n', stderr);
    }
    for (NSNumber *index in state.textures) {
        fprintf(stderr, "texture %s %s\n", index.stringValue.UTF8String, state.textures[index].UTF8String);
    }
    funlockfile(stderr);
}

static void traceIndices(id encoder, MTLPrimitiveType primitive, NSUInteger count, MTLIndexType type,
                         id<MTLBuffer> buffer, NSUInteger offset, NSInteger baseVertex) {
    DockMetalBindings *state = bindings(encoder);
    if (!tracesGeometry(state.shader) || buffer.storageMode != MTLStorageModeShared) return;
    NSUInteger stride = type == MTLIndexTypeUInt32 ? sizeof(uint32_t) : sizeof(uint16_t);
    if (offset > buffer.length || count > (buffer.length - offset) / stride) return;
    const uint8_t *data = (const uint8_t *)buffer.contents + offset;
    flockfile(stderr);
    fprintf(stderr, "indices %s type=%lu base=%ld values=", state.shader.UTF8String,
        (unsigned long)primitive, (long)baseVertex);
    for (NSUInteger index = 0; index < count; index++) {
        uint32_t vertex = 0;
        memcpy(&vertex, data + index * stride, stride);
        fprintf(stderr, "%s%u", index ? "," : "", vertex);
    }
    fputc('\n', stderr);
    funlockfile(stderr);
}

// Called only by the offscreen test harness when it uses a synthetic fixture.
// The files contain raw BGRA test vectors and stay outside the web root.
void dockTraceCopySyntheticStages(const void *queuePointer, const char *directoryPath) {
    id<MTLCommandQueue> queue = (__bridge id<MTLCommandQueue>)queuePointer;
    NSString *directory = [NSString stringWithUTF8String:directoryPath];
    NSArray<id<MTLTexture>> *textures = @[stageCroppedInput ?: (id)[NSNull null],
        stageBackdrop ?: (id)[NSNull null], stageShelf ?: (id)[NSNull null]];
    NSArray<NSString *> *names = @[@"crop", @"backdrop", @"shelf"];
    for (NSUInteger index = 0; index < textures.count; index++) {
        id<MTLTexture> texture = textures[index];
        if ((id)texture == [NSNull null] || texture.pixelFormat != MTLPixelFormatBGRA8Unorm
            || (index == 2 && texture.height > 128)) continue;
        for (NSUInteger level = 0; level < texture.mipmapLevelCount; level++) {
            NSUInteger width = MAX(1, texture.width >> level), height = MAX(1, texture.height >> level);
            NSUInteger bytesPerRow = (width * 4 + 255) & ~(NSUInteger)255;
            id<MTLBuffer> buffer = [queue.device newBufferWithLength:bytesPerRow * height
                options:MTLResourceStorageModeShared];
            id<MTLCommandBuffer> command = [queue commandBuffer];
            id<MTLBlitCommandEncoder> encoder = [command blitCommandEncoder];
            [encoder copyFromTexture:texture sourceSlice:0 sourceLevel:level sourceOrigin:MTLOriginMake(0, 0, 0)
                sourceSize:MTLSizeMake(width, height, 1) toBuffer:buffer destinationOffset:0
                destinationBytesPerRow:bytesPerRow destinationBytesPerImage:bytesPerRow * height];
            [encoder endEncoding];
            [command commit];
            [command waitUntilCompleted];
            if (command.error || !buffer) continue;
            NSMutableData *data = [NSMutableData dataWithCapacity:width * height * 4];
            for (NSUInteger row = 0; row < height; row++) {
                [data appendBytes:(const uint8_t *)buffer.contents + row * bytesPerRow length:width * 4];
            }
            NSString *filename = [NSString stringWithFormat:@"%@-%lux%lu-level%lu.bgra",
                names[index], (unsigned long)width, (unsigned long)height, (unsigned long)level];
            [data writeToFile:[directory stringByAppendingPathComponent:filename] atomically:YES];
        }
    }
}

static void tracedDraw(id self, SEL selector, MTLPrimitiveType type, NSUInteger start, NSUInteger count) {
    traceDraw(self, start, count);
    drawPrimitives(self, selector, type, start, count);
}

static void tracedDrawRepeated(id self, SEL selector, MTLPrimitiveType type, NSUInteger start,
                               NSUInteger count, NSUInteger instances) {
    traceDraw(self, start, count);
    drawRepeatedPrimitives(self, selector, type, start, count, instances);
}

static void tracedDrawInstances(id self, SEL selector, MTLPrimitiveType type, NSUInteger start,
                                NSUInteger count, NSUInteger instances, NSUInteger base) {
    traceDraw(self, start, count);
    drawInstancedPrimitives(self, selector, type, start, count, instances, base);
}

static void tracedDrawIndexed(id self, SEL selector, MTLPrimitiveType type, NSUInteger count, MTLIndexType indexType,
                              id<MTLBuffer> buffer, NSUInteger offset) {
    traceIndices(self, type, count, indexType, buffer, offset, 0);
    traceDraw(self, 0, count);
    drawIndexedPrimitives(self, selector, type, count, indexType, buffer, offset);
}

static void tracedDrawIndexedRepeated(id self, SEL selector, MTLPrimitiveType type, NSUInteger count,
                                      MTLIndexType indexType, id<MTLBuffer> buffer, NSUInteger offset,
                                      NSUInteger instances) {
    traceIndices(self, type, count, indexType, buffer, offset, 0);
    traceDraw(self, 0, count);
    drawIndexedRepeatedPrimitives(self, selector, type, count, indexType, buffer, offset, instances);
}

static void tracedDrawIndexedInstances(id self, SEL selector, MTLPrimitiveType type, NSUInteger count,
                                       MTLIndexType indexType, id<MTLBuffer> buffer, NSUInteger offset,
                                       NSUInteger instances, NSInteger baseVertex, NSUInteger baseInstance) {
    traceIndices(self, type, count, indexType, buffer, offset, baseVertex);
    traceDraw(self, 0, count);
    drawIndexedInstancedPrimitives(self, selector, type, count, indexType, buffer, offset,
                                  instances, baseVertex, baseInstance);
}

static IMP hook(Class type, SEL selector, IMP replacement) {
    Method method = class_getInstanceMethod(type, selector);
    if (!method) return NULL;
    IMP original = method_getImplementation(method);
    class_replaceMethod(type, selector, replacement, method_getTypeEncoding(method));
    return original;
}

__attribute__((constructor))
static void traceMetal(void) {
    @autoreleasepool {
        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device) return;
        Class type = object_getClass(device);
        makePipeline = (MakePipeline)hook(type, @selector(newRenderPipelineStateWithDescriptor:error:),
                                          (IMP)tracedPipeline);
        makeReflectedPipeline = (MakeReflectedPipeline)hook(
            type, @selector(newRenderPipelineStateWithDescriptor:options:reflection:error:),
            (IMP)tracedReflectedPipeline);

        id<MTLCommandBuffer> command = [[device newCommandQueue] commandBuffer];
        MTLTextureDescriptor *target = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
            width:1 height:1 mipmapped:NO];
        target.usage = MTLTextureUsageRenderTarget;
        MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture = [device newTextureWithDescriptor:target];
        id<MTLRenderCommandEncoder> encoder = [command renderCommandEncoderWithDescriptor:pass];
        Class encoderType = object_getClass(encoder);
        if (!encoderType) return;
        [encoder endEncoding];
        makeEncoder = (MakeEncoder)hook(object_getClass(command), @selector(renderCommandEncoderWithDescriptor:),
                                        (IMP)tracedEncoder);
        bindPipeline = (BindPipeline)hook(encoderType, @selector(setRenderPipelineState:), (IMP)tracedBindPipeline);
        bindVertexBytes = (BindBytes)hook(encoderType, @selector(setVertexBytes:length:atIndex:), (IMP)tracedVertexBytes);
        bindFragmentBytes = (BindBytes)hook(encoderType, @selector(setFragmentBytes:length:atIndex:), (IMP)tracedFragmentBytes);
        bindFragmentTexture = (BindTexture)hook(encoderType, @selector(setFragmentTexture:atIndex:), (IMP)tracedFragmentTexture);
        bindVertexBuffer = (BindBuffer)hook(encoderType, @selector(setVertexBuffer:offset:atIndex:), (IMP)tracedVertexBuffer);
        bindFragmentBuffer = (BindBuffer)hook(encoderType, @selector(setFragmentBuffer:offset:atIndex:), (IMP)tracedFragmentBuffer);
        bindVertexOffset = (BindOffset)hook(encoderType, @selector(setVertexBufferOffset:atIndex:), (IMP)tracedVertexOffset);
        bindFragmentOffset = (BindOffset)hook(encoderType, @selector(setFragmentBufferOffset:atIndex:), (IMP)tracedFragmentOffset);
        drawPrimitives = (Draw)hook(encoderType, @selector(drawPrimitives:vertexStart:vertexCount:), (IMP)tracedDraw);
        drawRepeatedPrimitives = (DrawRepeated)hook(encoderType,
            @selector(drawPrimitives:vertexStart:vertexCount:instanceCount:), (IMP)tracedDrawRepeated);
        drawInstancedPrimitives = (DrawInstances)hook(encoderType,
            @selector(drawPrimitives:vertexStart:vertexCount:instanceCount:baseInstance:), (IMP)tracedDrawInstances);
        drawIndexedPrimitives = (DrawIndexed)hook(encoderType,
            @selector(drawIndexedPrimitives:indexCount:indexType:indexBuffer:indexBufferOffset:), (IMP)tracedDrawIndexed);
        drawIndexedRepeatedPrimitives = (DrawIndexedRepeated)hook(encoderType,
            @selector(drawIndexedPrimitives:indexCount:indexType:indexBuffer:indexBufferOffset:instanceCount:),
            (IMP)tracedDrawIndexedRepeated);
        drawIndexedInstancedPrimitives = (DrawIndexedInstances)hook(encoderType,
            @selector(drawIndexedPrimitives:indexCount:indexType:indexBuffer:indexBufferOffset:instanceCount:baseVertex:baseInstance:),
            (IMP)tracedDrawIndexedInstances);
    }
}
