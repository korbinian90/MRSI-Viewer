// Build constants that tested modules read. Tests run as the MINC build; the
// default build's behaviour is tested with vi.stubGlobal("__MINC__", false).
Object.assign(globalThis, { __MINC__: true });
