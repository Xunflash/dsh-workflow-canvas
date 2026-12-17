window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.session.js',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const { useLayoutEffect, useRef, useState } = React;
    const { assets, page } = globalThis.__aiTheaterParts;
    const { TYPE_KEYS } = assets;
    const { TheaterPage } = page;
    function presetText(value) {
      return typeof value === 'string' && value !== '' ? value : '';
    }

    function quoteNodeIntoSession(ctx, sessionId, node, project, t) {
      if (!node || !sessionId) return false;
      const scoped = ctx.sessions?.scope?.(sessionId);
      const shell = scoped?.get?.('conversation')?.input?.for?.(scoped);
      if (!shell || typeof shell.actions?.captureInsertion !== 'function' || typeof shell.insertReference !== 'function') return false;
      const span = shell.actions.captureInsertion();
      const title = node.title || (TYPE_KEYS[node.type] ? t(TYPE_KEYS[node.type]) : node.type);
      const inserted = shell.insertReference({
        source: 'theater-node',
        ref: `${sessionId}:${project?.id || ''}:${node.id}`,
        label: title,
        appearance: 'file',
        clipboardText: title,
      }, { start: span.end, end: span.end, draftRev: span.draftRev });
      if (inserted && typeof shell.focus === 'function') shell.focus();
      return inserted;
    }

    function presetOf(sessions, sessionId) {
      const direct = presetText(sessions?.byId?.[sessionId]?.projectionValues?.agentPreset);
      const shared = presetText(sessions?.projectionsBySession?.[sessionId]?.values?.agentPreset);
      return direct || shared;
    }

    function placeCanvas(host) {
      const content = host?.closest('[data-conversation-content]');
      if (!content) return null;
      content.classList.add('ait-theater-split');
      return content;
    }

    class ChatBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        if (this.state.failed) {
          return h('div', { className: 'ait-state-card is-error', role: 'alert' },
            h('p', { className: 'ait-note' }, this.props.fallback),
          );
        }
        return this.props.children;
      }
    }

    function TheaterOverlay(props) {
      const sessionId = props.sessionId;
      const anchorRef = useRef(null);
      const [content, setContent] = useState(null);
      const listed = props.useSessions((state) => presetOf(state, sessionId));
      const projected = typeof props.useProjection === 'function'
        ? props.useProjection('agentPreset', (value) => presetText(value))
        : '';
      const mode = listed || projected;
      useLayoutEffect(() => {
        if (mode !== 'theater') return undefined;
        const anchor = anchorRef.current;
        if (!anchor || anchor.closest('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]')) return undefined;
        const found = anchor.closest('[data-conversation-content]') || null;
        if (!found) return undefined;
        found.classList.add('ait-theater-split');
        setContent(found);
        return () => found.classList.remove('ait-theater-split');
      }, [mode, sessionId]);
      if (mode !== 'theater') return null;
      const canvas = h('div', { className: 'ait-canvas-host' }, h(TheaterPage, {
        ...props,
        t: props.t,
        embedded: true,
        onChat: () => {},
        onQuoteNode: props.onQuoteNode,
      }));
      return h(React.Fragment, null,
        h('span', { ref: anchorRef, hidden: true }),
        content && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal(canvas, content) : null,
      );
    }
    return { presetText, quoteNodeIntoSession, presetOf, placeCanvas, ChatBoundary, TheaterOverlay };
  },
});
