window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  factory(require) {

    return {
      inject: ['slots', 'locale', 'layout', 'uiWorkspace', 'sessions', 'uiConversation', 'inputTriggers', 'sidebarRight'],
      async apply(ctx) {
        const prior = globalThis.__aiTheaterParts;
        const parts = {};
        globalThis.__aiTheaterParts = parts;
        try {
          parts.assets = await require.async('./client.assets.js');
          parts.canvas = await require.async('./client.canvas.js');
          parts.ui = await require.async('./client.ui.js');
          parts.widgets = await require.async('./client.widgets.js');
          parts.workflow = await require.async('./client.workflow.js');
          parts.page = await require.async('./client.page.js');
          parts.session = await require.async('./client.session.js');
          parts.settings = await require.async('./client.settings.js');
          const boot = await require.async('./client.boot.js');
          boot.applyLoaded(ctx);
        } finally {
          if (prior === undefined) delete globalThis.__aiTheaterParts;
          else globalThis.__aiTheaterParts = prior;
        }
      },
    };
  },
});
