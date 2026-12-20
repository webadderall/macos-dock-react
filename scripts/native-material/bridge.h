void resolve_dock_configuration(void *result);
unsigned int medium_dock_size_tag(void);
void set_dock_size(void *configuration, const void *size);
void disable_dock_adaptation(void *result, const void *configuration);
void initialize_dock_provider(void *result, void *configuration);
void initialize_material_context(void *result, void *environment);
void *resolve_dock_layers(const void *context, const void *provider);
