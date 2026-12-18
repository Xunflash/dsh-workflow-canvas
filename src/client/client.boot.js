window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.boot.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    function applyLoaded(ctx) {
    const { assets, canvas, page, session, widgets } = globalThis.__aiTheaterParts;
    const { ZH, EN, CSS } = assets;
    const { PanelIcon, rpc, mainSessionId } = canvas;
    const { TheaterPage } = page;
    const { TheaterOverlay, quoteNodeIntoSession } = session;
    if (widgets?.registerNodeRenderer && typeof globalThis === 'object' && globalThis) {
      globalThis.__aiTheaterCanvas__ = {
        ...(globalThis.__aiTheaterCanvas__ || {}),
        registerNodeRenderer: widgets.registerNodeRenderer,
      };
    }

        ctx.effect(() => ctx.inputTriggers.registerSource({
          trigger: '@',
          name: 'theater-node',
          order: 40,
          showGroupTitle: false,
          candidates() { return Promise.resolve([]); },
          onPick() {},
          codec: {
            clipboardText(ref) { return ref; },
            async serialize(ref, signal) {
              const parts = String(ref).split(':');
              const sessionId = parts.length === 3 ? parts.shift() : mainSessionId(ctx.sessions?.list?.getSnapshot?.());
              const [projectId, nodeId] = parts;
              const result = await rpc('nodeQuote', { sessionId, projectId, nodeId }, signal);
              if (result.ok === false) throw new Error(result.detail || result.error || 'no-node');
              return result.text || '';
            },
          },
        }));
        ctx.effect(() => ctx.locale.register('aiTheater', { zh: ZH, en: EN }));
        const t = ctx.locale.bind('aiTheater');
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.aiTheater = '1';
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => {
            style.remove();
            document.documentElement.classList.remove('ait-theater-focus');
            document.querySelector('.ait-focus-frame')?.classList.remove('ait-focus-frame');
            document.querySelector('.ait-focus-sidebar')?.classList.remove('ait-focus-sidebar');
          };
        });
        const pageProps = (props) => ({
          ...props,
          t,
          sessions: ctx.sessions,
          onOpenSession: (id) => ctx.uiWorkspace.openSession(id),
          onOpenSubagent: (childSessionId, parentSessionId) => {
            if (!childSessionId || !parentSessionId || childSessionId === parentSessionId) return;
            if (ctx.uiWorkspace?.openSession) {
              ctx.layout?.selectPanel?.(null);
              ctx.uiWorkspace.openSession({ parentSessionId, childSessionId, mode: 'continuable' });
              return;
            }
            if (!ctx.sidebarRight?.openResource) return;
            const query = new URLSearchParams({ parent: parentSessionId, mode: 'continuable' });
            ctx.sidebarRight.openResource(`dsh-resource://subagentchat/session/${encodeURIComponent(childSessionId)}?${query}`, { kind: 'subagentchat' });
          },
          onQuoteNode: (node, project, sessionId = props.sessionId) => quoteNodeIntoSession(ctx, sessionId, node, project, t),
        });
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'ai-theater-canvas',
          order: -100,
          priority: -10,
        }, (props) => h(TheaterOverlay, pageProps(props))));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'ai-theater', locale: 'aiTheater' }, (props) => h(TheaterPage, {
          ...pageProps(props),
          onChat: () => ctx.layout.selectPanel(null),
        })));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'ai-theater', order: 5, locale: 'aiTheater', label: () => t('panel'),
        }, PanelIcon));
        const { CanvasSettings } = globalThis.__aiTheaterParts.settings;
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'ai-theater',
          order: 40,
          label: () => t('settingsNav'),
        }, (props) => h(CanvasSettings, { t, close: props.close, useSessions: props.useSessions })));
    }
    return { applyLoaded };
  },
});
