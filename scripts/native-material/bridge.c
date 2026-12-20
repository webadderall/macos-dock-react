#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include "bridge.h"

#define SWIFT __attribute__((swiftcall))
#define INDIRECT __attribute__((swift_indirect_result))
#define SELF __attribute__((swift_context))

static void *symbol(const char *name) {
    void *value = dlsym(RTLD_DEFAULT, name);
    if (value == NULL) {
        fprintf(stderr, "Missing native symbol: %s\n", name);
        exit(EXIT_FAILURE);
    }
    return value;
}

void resolve_dock_configuration(void *result) {
    typedef SWIFT void (*Getter)(void * INDIRECT);
    Getter get = (Getter)symbol("$s13DesignLibrary21GlassMaterialProviderV13ConfigurationV4dockAEvgZ");
    get(result);
}

unsigned int medium_dock_size_tag(void) {
    return *(const unsigned int *)symbol("$s13DesignLibrary21GlassMaterialProviderV4SizeO6mediumyA2EmFWC");
}

void set_dock_size(void *configuration, const void *size) {
    typedef SWIFT void (*Setter)(const void *, void * SELF);
    Setter set = (Setter)symbol("$s13DesignLibrary21GlassMaterialProviderV13ConfigurationV4sizeAC4SizeOvs");
    set(size, configuration);
}

void disable_dock_adaptation(void *result, const void *configuration) {
    typedef SWIFT void (*Method)(void * INDIRECT, _Bool, const void * SELF);
    Method method = (Method)symbol("$s13DesignLibrary21GlassMaterialProviderV13ConfigurationV8adaptiveyAESbF");
    method(result, 0, configuration);
}

void initialize_dock_provider(void *result, void *configuration) {
    typedef SWIFT void (*Initializer)(void * INDIRECT, void *);
    Initializer initialize = (Initializer)symbol("$s13DesignLibrary21GlassMaterialProviderV13configurationA2C13ConfigurationV_tcfC");
    initialize(result, configuration);
}

void initialize_material_context(void *result, void *environment) {
    typedef SWIFT void (*Initializer)(void * INDIRECT, void *);
    Initializer initialize = (Initializer)symbol("$s7SwiftUI8MaterialVAAE7ContextV11environmentAeA17EnvironmentValuesV_tcfC");
    initialize(result, environment);
}

void *resolve_dock_layers(const void *context, const void *provider) {
    typedef SWIFT void *(*Resolve)(const void *, const void * SELF);
    Resolve resolve = (Resolve)symbol("$s13DesignLibrary21GlassMaterialProviderV13resolveLayers2inSay7SwiftUI0D0VAFE5LayerVGAhFE7ContextV_tF");
    return resolve(context, provider);
}
