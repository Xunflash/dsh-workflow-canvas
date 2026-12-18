window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.widgets.js',
  factory(require) {
    const React = require('react');
    require('react-dom');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;
    const { assets, canvas, ui } = globalThis.__aiTheaterParts;
    const { Button, Input, Checkbox, Modal, AdvancedSection, Choice } = ui;
    const { Icons, TYPE_KEYS, NODE_WIDTH, NODE_HEIGHT, NODE_MENUS } = assets;
    const { explain, contextDefaults, typeLabel, roleOptions, progressLabel, waitingMedia, wideVideoCard, nodeSize, mediaSrc } = canvas;

    const SAFE_IMAGE_URL = /^(?:https?:\/\/[^\s]+|\/ai-theater\/media\/[A-Za-z0-9._-]+|data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)$/;
    const SAFE_MEDIA_URL = /^(?:https?:\/\/[^\s]+|\/ai-theater\/media\/[A-Za-z0-9._-]+(?:#(?:image|video|audio))?|data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)$/;
    const AGENT_ROLE_KEYS = {
      writer: 'roleWriter',
      planner: 'rolePlanner',
      reviewer: 'roleReviewer',
      runner: 'roleRunner',
      developer: 'roleDeveloper',
    };
    const nodeRenderers = new Map();

    function registerNodeRenderer(typeOrKey, renderer) {
      if (typeof typeOrKey !== 'string' || !typeOrKey.trim() || typeof renderer !== 'function') return () => {};
      const key = typeOrKey.trim();
      nodeRenderers.set(key, renderer);
      return () => {
        if (nodeRenderers.get(key) === renderer) nodeRenderers.delete(key);
      };
    }

    if (typeof globalThis === 'object' && globalThis) {
      globalThis.__aiTheaterCanvas__ = {
        ...(globalThis.__aiTheaterCanvas__ || {}),
        registerNodeRenderer,
      };
    }

    function overviewNodeFill(node) {
      if (!node) return 'var(--dsw-alias-label-tertiary)';
      if (node.status === 'error') return 'var(--dsw-alias-state-error-primary)';
      if (node.status === 'skipped') return 'var(--dsw-alias-label-tertiary)';
      if (node.status === 'generating') return 'var(--ait-accent, var(--dsw-alias-brand-primary))';
      if (node.type === 'agent' || node.type === 'team') return 'var(--ait-cat-agent, var(--dsw-alias-brand-primary))';
      if (node.media) return 'var(--ait-cat-media, var(--dsw-alias-brand-primary))';
      if (node.type === 'skill') return 'var(--ait-cat-skill, var(--dsw-alias-label-secondary))';
      if (node.type === 'folder' || node.type === 'lead') return 'var(--ait-accent, var(--dsw-alias-brand-primary))';
      return 'var(--dsw-alias-label-tertiary)';
    }

    function overviewEdgeStroke(edge) {
      if (edge?.role === 'skill') return 'var(--ait-cat-skill, #b87014)';
      if (edge?.role === 'feedback') return 'var(--dsw-alias-state-warn-primary, #d97706)';
      if (edge?.role === 'target') return 'var(--ait-accent, var(--dsw-alias-brand-primary))';
      return 'var(--ait-wire-default, #8b95a5)';
    }

    function Overview({ canvasRef, hostSize = null, syncMaskRef = null, nodes, edges = [], nodeTypes, selectedId = '', focusNodeIds = null, focusEdgeIds = null, contextNodeIds = null, contextEdgeIds = null, view, tick, label, emptyLabel, t, onJump }) {
      const ref = useRef(null);
      const maskRef = useRef(null);
      const list = Array.isArray(nodes) ? nodes : [];
      const wires = Array.isArray(edges) ? edges : [];
      const width = 216;
      const height = 136;
      const pad = 10;
      const zoom = view?.zoom > 0 ? view.zoom : 1;
      const sizeOf = (node) => (typeof nodeSize === 'function'
        ? nodeSize(node, nodeTypes)
        : { width: wideVideoCard(node, nodeTypes) ? 360 : NODE_WIDTH, height: NODE_HEIGHT });
      const nodeMap = new Map(list.map((node) => [node.id, { node, size: sizeOf(node) }]));
      const hostRect = hostSize || canvasRef?.current?.getBoundingClientRect();
      const vpWorld = hostRect ? {
        minX: -view.x / zoom,
        minY: -view.y / zoom,
        maxX: (-view.x + hostRect.width) / zoom,
        maxY: (-view.y + hostRect.height) / zoom,
      } : null;
      const graphBounds = list.length
        ? list.reduce((acc, node) => {
          const size = nodeMap.get(node.id).size;
          return {
            minX: Math.min(acc.minX, node.x),
            minY: Math.min(acc.minY, node.y),
            maxX: Math.max(acc.maxX, node.x + size.width),
            maxY: Math.max(acc.maxY, node.y + size.height),
          };
        }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })
        : { minX: 0, minY: 0, maxX: NODE_WIDTH, maxY: NODE_HEIGHT };
      const bounds = list.length && vpWorld ? {
        minX: Math.min(graphBounds.minX, vpWorld.minX),
        minY: Math.min(graphBounds.minY, vpWorld.minY),
        maxX: Math.max(graphBounds.maxX, vpWorld.maxX),
        maxY: Math.max(graphBounds.maxY, vpWorld.maxY),
      } : graphBounds;
      const worldWidth = Math.max(NODE_WIDTH, bounds.maxX - bounds.minX);
      const worldHeight = Math.max(NODE_HEIGHT, bounds.maxY - bounds.minY);
      const scale = Math.min((width - pad * 2) / worldWidth, (height - pad * 2) / worldHeight);
      const offsetX = (width - worldWidth * scale) / 2;
      const offsetY = (height - worldHeight * scale) / 2;
      const toX = (value) => offsetX + (value - bounds.minX) * scale;
      const toY = (value) => offsetY + (value - bounds.minY) * scale;
      const viewportBox = (currentView, currentHost) => {
        if (!list.length || !currentHost) return null;
        const z = currentView?.zoom > 0 ? currentView.zoom : 1;
        const minX = -currentView.x / z;
        const minY = -currentView.y / z;
        const maxX = (-currentView.x + currentHost.width) / z;
        const maxY = (-currentView.y + currentHost.height) / z;
        const rawW = Math.max(10, (maxX - minX) * scale);
        const rawH = Math.max(8, (maxY - minY) * scale);
        const vw = Math.min(width, rawW);
        const vh = Math.min(height, rawH);
        const vx = Math.max(0, Math.min(width - vw, toX(minX)));
        const vy = Math.max(0, Math.min(height - vh, toY(minY)));
        return { x: vx, y: vy, width: vw, height: vh };
      };
      const viewport = viewportBox(view, hostRect);
      if (syncMaskRef && typeof syncMaskRef === 'object') {
        syncMaskRef.current = (nextView, nextHost) => {
          const el = maskRef.current;
          const box = viewportBox(nextView, nextHost || hostRect);
          if (!el || !box || !viewport) return;
          const sx = box.width / Math.max(1, viewport.width);
          const sy = box.height / Math.max(1, viewport.height);
          const tx = box.x - viewport.x * sx;
          const ty = box.y - viewport.y * sy;
          el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
        };
      }
      const placeholderText = emptyLabel || (typeof t === 'function' ? t('nodesEmpty') : label || '');
      function jump(event) {
        if (!list.length || typeof onJump !== 'function') return;
        const rect = ref.current?.getBoundingClientRect();
        const host = hostSize || canvasRef?.current?.getBoundingClientRect();
        if (!rect || !host || scale <= 0) return;
        const worldX = bounds.minX + (event.clientX - rect.left - offsetX) / scale;
        const worldY = bounds.minY + (event.clientY - rect.top - offsetY) / scale;
        onJump({ ...view, x: host.width / 2 - worldX * zoom, y: host.height / 2 - worldY * zoom });
      }
      function onKeyDown(event) {
        if (!list.length || typeof onJump !== 'function') return;
        const step = event.shiftKey ? 200 : 80;
        let dx = 0;
        let dy = 0;
        if (event.key === 'ArrowLeft') dx = step;
        else if (event.key === 'ArrowRight') dx = -step;
        else if (event.key === 'ArrowUp') dy = step;
        else if (event.key === 'ArrowDown') dy = -step;
        else return;
        event.preventDefault();
        event.stopPropagation();
        onJump({ ...view, x: view.x + dx, y: view.y + dy });
      }
      const hasFocusFilter = Boolean(focusNodeIds && focusNodeIds.size > 0);
      const denseWires = !hasFocusFilter && wires.length > 40;
      const miniEdges = list.length ? wires.map((edge) => {
        const from = nodeMap.get(edge.from);
        const to = nodeMap.get(edge.to);
        if (!from || !to || edge.from === edge.to) return null;
        const isFocusEdge = hasFocusFilter && Boolean(focusEdgeIds?.has?.(edge.id));
        const isContextEdge = hasFocusFilter && !isFocusEdge && Boolean(contextEdgeIds?.has?.(edge.id));
        return h('line', {
          key: edge.id || `${edge.from}-${edge.to}`,
          x1: toX(from.node.x + from.size.width),
          y1: toY(from.node.y + from.size.height / 2),
          x2: toX(to.node.x),
          y2: toY(to.node.y + to.size.height / 2),
          stroke: isFocusEdge ? 'var(--ait-accent, var(--dsw-alias-brand-primary))' : overviewEdgeStroke(edge),
          strokeWidth: isFocusEdge ? 1.7 : isContextEdge ? 1.15 : (denseWires ? 0.65 : (edge.role === 'target' ? 1.1 : 0.9)),
          strokeOpacity: hasFocusFilter ? (isFocusEdge ? 1 : isContextEdge ? 0.56 : 0.16) : (denseWires ? 0.18 : 0.55),
        });
      }) : null;
      return h('div', {
        className: `ait-overview${list.length ? '' : ' is-empty'}`,
        ref,
        role: 'group',
        tabIndex: 0,
        'aria-label': label,
        'data-view': tick,
        onKeyDown,
        onPointerDown: (event) => {
          event.stopPropagation();
          event.preventDefault();
          if (!list.length) return;
          jump(event);
          let rafId = 0;
          let latest = null;
          const hasRaf = typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';
          const move = (ev) => {
            if (!hasRaf) { jump(ev); return; }
            latest = ev;
            if (!rafId) {
              rafId = requestAnimationFrame(() => {
                rafId = 0;
                if (latest) { const e = latest; latest = null; jump(e); }
              });
            }
          };
          const up = () => {
            if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
            if (latest) { const e = latest; latest = null; jump(e); }
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
        },
      }, h('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': true },
        list.length ? h(React.Fragment, null,
          miniEdges,
          list.map((node) => {
            const size = nodeMap.get(node.id).size;
            const isSelected = Boolean(selectedId && node.id === selectedId);
            const isFocusNode = hasFocusFilter && focusNodeIds.has(node.id);
            const isContextNode = hasFocusFilter && !isFocusNode && Boolean(contextNodeIds?.has?.(node.id));
            return h('rect', {
              key: node.id,
              x: toX(node.x),
              y: toY(node.y),
              width: Math.max(4, size.width * scale),
              height: Math.max(3, size.height * scale),
              rx: 2,
              fill: overviewNodeFill(node),
              stroke: isSelected || isFocusNode ? 'var(--ait-accent, var(--dsw-alias-brand-primary))' : undefined,
              strokeWidth: isSelected || isFocusNode ? 1.5 : undefined,
              opacity: hasFocusFilter
                ? (isFocusNode ? 1 : isContextNode ? 0.65 : 0.25)
                : (isSelected || node.status === 'error' || node.status === 'generating' ? 1 : node.type === 'folder' || node.type === 'lead' ? 0.9 : 0.8),
            });
          }),
          viewport ? h('rect', { ref: maskRef, className: 'ait-overview-mask', x: viewport.x, y: viewport.y, width: viewport.width, height: viewport.height, rx: 3, style: { transform: 'none', transformOrigin: '0 0' } }) : null,
        ) : h(React.Fragment, null,
          h('rect', {
            className: 'ait-overview-empty-frame',
            x: pad,
            y: pad,
            width: width - pad * 2,
            height: height - pad * 2,
            rx: 8,
            fill: 'none',
            stroke: 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
            strokeWidth: 1,
            strokeDasharray: '4 4',
          }),
          placeholderText ? h('text', {
            className: 'ait-overview-empty-label',
            x: width / 2,
            y: height / 2,
            textAnchor: 'middle',
            dominantBaseline: 'central',
            fill: 'var(--dsw-alias-label-tertiary)',
            fontSize: 11,
          }, placeholderText) : null,
        ),
      ));
    }

    function cardAccent(appearance) {
      const accent = appearance && typeof appearance === 'object' && !Array.isArray(appearance) ? appearance.accent : '';
      return typeof accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(accent) ? accent : '';
    }

    function isDarkAccent(hex) {
      if (typeof hex !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return false;
      const toLinear = (value) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
      };
      const r = toLinear(parseInt(hex.slice(1, 3), 16));
      const g = toLinear(parseInt(hex.slice(3, 5), 16));
      const b = toLinear(parseInt(hex.slice(5, 7), 16));
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 0.28;
    }

    function stripInlineMarkdown(value) {
      return String(value || '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/(\*\*|__)(.*?)\1/g, '$2')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .trim();
    }

    function inferMediaKind(item, url) {
      if (item && typeof item === 'object' && (item.kind === 'video' || item.kind === 'audio' || item.kind === 'image')) return item.kind;
      if (/(?:\.(?:mp4|webm|mov)(?:[?#]|$)|#video$)/i.test(url)) return 'video';
      if (/(?:\.(?:mp3|wav|ogg|m4a)(?:[?#]|$)|#audio$)/i.test(url)) return 'audio';
      return 'image';
    }

    function safeMediaEntry(item) {
      let url = '';
      if (typeof item === 'string') {
        const trimmed = item.trim();
        url = SAFE_MEDIA_URL.test(trimmed) ? trimmed : '';
      } else if (item && typeof item === 'object') {
        if (typeof item.id === 'string' && item.id) {
          const src = mediaSrc(item);
          url = SAFE_MEDIA_URL.test(src) ? src : '';
        } else if (typeof item.url === 'string') {
          const trimmed = item.url.trim();
          url = SAFE_MEDIA_URL.test(trimmed) ? trimmed : '';
        } else if (typeof item.remoteUrl === 'string') {
          const trimmed = item.remoteUrl.trim();
          url = SAFE_MEDIA_URL.test(trimmed) ? trimmed : '';
        }
      }
      if (!url) return null;
      return { url, kind: inferMediaKind(item, url) };
    }

    function safeImageSrc(item) {
      const entry = safeMediaEntry(item);
      if (!entry || entry.kind !== 'image') return '';
      return SAFE_IMAGE_URL.test(entry.url) ? entry.url : '';
    }

    function cardImage(value, label) {
      const raw = Array.isArray(value) ? value : value ? [value] : [];
      const urls = raw.map(safeImageSrc).filter(Boolean).slice(0, 4);
      if (!urls.length) return null;
      return h('div', { className: 'ait-image-grid' },
        urls.map((src, index) => h('img', {
          key: `${src}-${index}`,
          className: 'ait-media',
          src,
          alt: label || '',
          loading: 'lazy',
          decoding: 'async',
        })),
      );
    }

    function cardMedia(value, label) {
      const raw = Array.isArray(value) ? value : value ? [value] : [];
      const entries = raw.map(safeMediaEntry).filter(Boolean).slice(0, 4);
      if (!entries.length) return null;
      if (entries.every((entry) => entry.kind === 'image')) {
        return h('div', { className: 'ait-image-grid' },
          entries.map((entry, index) => h('img', {
            key: `${entry.url}-${index}`,
            className: 'ait-media',
            src: entry.url,
            alt: label || '',
            loading: 'lazy',
            decoding: 'async',
          })),
        );
      }
      return h('div', { className: 'ait-video-list' },
        entries.map((entry, index) => {
          if (entry.kind === 'video') {
            return h('video', {
              key: `${entry.url}-${index}`,
              className: 'ait-media',
              src: entry.url,
              controls: true,
              playsInline: true,
              preload: 'metadata',
              'aria-label': label || '',
              onPointerDown: (event) => event.stopPropagation(),
            });
          }
          if (entry.kind === 'audio') {
            return h('audio', {
              key: `${entry.url}-${index}`,
              className: 'ait-media',
              src: entry.url,
              controls: true,
              preload: 'metadata',
              'aria-label': label || '',
              onPointerDown: (event) => event.stopPropagation(),
            });
          }
          return h('img', {
            key: `${entry.url}-${index}`,
            className: 'ait-media',
            src: entry.url,
            alt: label || '',
            loading: 'lazy',
            decoding: 'async',
          });
        }),
      );
    }

    function collectDeclaredMedia(node, nodeTypes) {
      const def = Array.isArray(nodeTypes) ? nodeTypes.find((item) => item?.id === node?.type) : null;
      const spec = def?.card;
      if (!spec || spec.version !== 1 || !Array.isArray(spec.fields)) return [];
      const seen = new Set();
      const items = [];
      for (const field of spec.fields) {
        if (!field || (field.display !== 'media' && field.display !== 'image') || !Array.isArray(field.path)) continue;
        const val = readSafePath(node, field.path);
        const raw = Array.isArray(val) ? val : val ? [val] : [];
        for (const entry of raw) {
          const parsed = field.display === 'image'
            ? (() => { const url = safeImageSrc(entry); return url ? { url, kind: 'image' } : null; })()
            : safeMediaEntry(entry);
          if (!parsed || seen.has(parsed.url)) continue;
          seen.add(parsed.url);
          items.push({ kind: parsed.kind, url: parsed.url, label: field.label || '' });
          if (items.length >= 16) return items;
        }
      }
      return items;
    }

    function collectDeclaredImages(node, nodeTypes) {
      return collectDeclaredMedia(node, nodeTypes).filter((item) => item.kind === 'image');
    }

    function parseMindmapItems(value) {
      const items = [];
      const push = (depth, label) => {
        const clean = String(label || '').trim();
        if (!clean || items.length >= 8) return;
        items.push({ depth: Math.max(0, Math.min(3, depth)), label: clean });
      };
      if (Array.isArray(value)) {
        const walk = (list, baseDepth) => {
          for (const entry of list) {
            if (items.length >= 8) break;
            if (typeof entry === 'string') push(baseDepth, entry);
            else if (entry && typeof entry === 'object') {
              const depth = Number.isFinite(Number(entry.depth)) ? Number(entry.depth) : baseDepth;
              push(depth, entry.label || entry.title || entry.text || '');
              if (Array.isArray(entry.children)) walk(entry.children, depth + 1);
            }
          }
        };
        walk(value, 0);
        return items;
      }
      if (typeof value !== 'string') return items;
      const source = value.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/\r\n/g, '\n');
      const lines = source.split('\n').filter((line) => line.trim());
      let seenHeading = false;
      for (const rawLine of lines) {
        if (items.length >= 8) break;
        const heading = rawLine.match(/^\s*(#{1,4})\s+(.+)$/);
        if (heading) {
          seenHeading = true;
          push(heading[1].length - 1, heading[2]);
          continue;
        }
        const bullet = rawLine.match(/^(\s*)(?:[-*+•]|\d+[.)])\s+(.+)$/);
        if (bullet) {
          const indentDepth = Math.floor(bullet[1].replace(/\t/g, '  ').length / 2);
          const depth = seenHeading ? indentDepth + 1 : (items.length === 0 && indentDepth === 0 ? 0 : indentDepth + 1);
          push(depth, bullet[2]);
          continue;
        }
        const trimmed = rawLine.trim();
        push(items.length === 0 ? 0 : (seenHeading ? 1 : 1), trimmed);
      }
      return items;
    }

    function mindmap(value) {
      const items = parseMindmapItems(value);
      if (!items.length) return null;
      const hasBranches = items.some((item) => item.depth >= 1);
      let branch = -1;
      return h('div', { className: hasBranches ? 'ait-mm-stage has-branches' : 'ait-mm-stage' },
        h('ol', { className: 'ait-mindmap' },
          items.map((item, index) => {
            if (item.depth === 0) {
              return h('li', {
                key: index,
                className: 'ait-mm-node is-root',
                'data-depth': 0,
                title: item.label,
              }, h('span', { className: 'ait-mm-label' }, item.label));
            }
            if (item.depth === 1) {
              branch += 1;
              return h('li', {
                key: index,
                className: 'ait-mm-node is-branch',
                'data-depth': 1,
                'data-branch': String(branch % 4),
                title: item.label,
              }, h('span', { className: 'ait-mm-label' }, item.label));
            }
            return h('li', {
              key: index,
              className: 'ait-mm-node is-leaf',
              'data-depth': item.depth,
              'data-branch': String(Math.max(0, branch) % 4),
              title: item.label,
            }, h('span', { className: 'ait-mm-label' }, item.label));
          }),
        ),
      );
    }

    function latestAgentMessage(node) {
      const runs = Array.isArray(node?.runs) ? node.runs : [];
      for (let i = runs.length - 1; i >= 0; i -= 1) {
        const messages = Array.isArray(runs[i]?.messages) ? runs[i].messages : [];
        for (let j = messages.length - 1; j >= 0; j -= 1) {
          const msg = messages[j];
          if (!msg || (msg.role && msg.role !== 'assistant')) continue;
          const content = typeof msg.text === 'string' ? msg.text.trim() : typeof msg.content === 'string' ? msg.content.trim() : '';
          if (content) return { text: content, sessionId: runs[i]?.sessionId || '' };
        }
      }
      return { text: '', sessionId: runs.at(-1)?.sessionId || '' };
    }

    function truncateInline(value, limit) {
      const raw = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      const trimmed = raw.trim();
      return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed;
    }

    function conversationToolLabel(activity) {
      const tool = activity?.tool;
      const steps = Number.isFinite(activity?.steps) && activity.steps > 0 ? Math.floor(activity.steps) : 0;
      const toolName = typeof tool === 'string' ? tool.trim() : typeof tool?.name === 'string' ? tool.name.trim() : '';
      if (!toolName && !steps) return '';
      const parts = [];
      if (toolName) parts.push(toolName);
      if (steps) parts.push(`step ${steps}`);
      return parts.join(' · ');
    }

    function conversationCard(node, activity, t, onOpen) {
      const liveText = typeof activity?.text === 'string' ? activity.text.trim() : '';
      const toolLabel = node.status === 'generating' ? conversationToolLabel(activity) : '';
      const runs = Array.isArray(node.runs) ? node.runs : [];
      const latestRunErrored = runs.length > 0 && runs.at(-1)?.status === 'error';
      const fallbackLatest = node.status === 'generating' && latestRunErrored && (activity?.streaming === true || Boolean(toolLabel))
        ? { text: '', sessionId: '' }
        : latestAgentMessage(node);
      const latest = liveText ? { text: liveText, sessionId: '' } : fallbackLatest;
      const replyText = liveText || latest.text;
      const displayText = truncateInline(stripInlineMarkdown(replyText || node.body || node.prompt || ''), 500);
      const streaming = activity?.streaming === true || (node.status === 'generating' && (Boolean(liveText) || Boolean(toolLabel)));
      const sessionId = activity?.sessionId || node.liveSessionId || latest.sessionId || '';
      const roleKey = AGENT_ROLE_KEYS[node.role];
      const roleLabel = roleKey ? t(roleKey) : (node.role || t('typeAgent'));
      return h('div', { className: 'ait-conversation-card' },
        h('div', { className: 'ait-conversation-meta' },
          h('span', { className: 'ait-conversation-role' }, roleLabel),
          h('span', { className: `ait-conversation-state${streaming ? ' is-live' : ''}` },
            streaming ? h('span', { className: 'ait-status-dot is-live', 'aria-hidden': true }) : null,
            streaming ? t('streamLive') : replyText ? t('latestReply') : t('awaitingReply'),
          ),
        ),
        toolLabel ? h('div', { className: 'ait-conversation-activity' },
          h('span', { className: 'ait-status-dot is-live', 'aria-hidden': true }),
          h('span', { className: 'ait-conversation-tool' }, toolLabel),
        ) : null,
        h('p', {
          className: 'ait-conversation-text',
          'data-streaming': streaming,
        }, displayText || t('awaitingReply')),
        sessionId && typeof onOpen === 'function' ? h(Button, {
          className: 'ait-conversation-open',
          variant: 'outline',
          size: 'sm',
          type: 'button',
          onPointerDown: (event) => event.stopPropagation(),
          onClick: (event) => { event.stopPropagation(); onOpen(sessionId); },
        }, Icons?.externalLink ? h(Icons.externalLink, { size: 12 }) : null, t('openConversation')) : null,
      );
    }

    function readSafePath(source, path) {
      if (!source || typeof source !== 'object' || !Array.isArray(path) || !path.length) return undefined;
      let cursor = source;
      for (const segment of path) {
        if (typeof segment !== 'string' || !segment) return undefined;
        if (segment === '__proto__' || segment === 'prototype' || segment === 'constructor') return undefined;
        if (cursor === null || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, segment)) return undefined;
        cursor = cursor[segment];
      }
      return cursor;
    }

    function cardProgress(val) {
      let value = NaN;
      let max = 100;
      let label = '';
      if (typeof val === 'number' && Number.isFinite(val)) {
        value = val >= 0 && val <= 1 && !Number.isInteger(val) ? val * 100 : val;
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        const raw = Number(val.value ?? val.current ?? val.score);
        const bound = Number(val.max ?? val.total ?? 100);
        if (Number.isFinite(raw)) value = raw;
        if (Number.isFinite(bound) && bound > 0) max = bound;
        if (typeof val.label === 'string') label = val.label;
      } else if (typeof val === 'string') {
        const parsed = Number(val.replace(/%$/, '').trim());
        if (Number.isFinite(parsed)) value = parsed;
      }
      if (!Number.isFinite(value)) return null;
      const pct = Math.max(0, Math.min(100, (value / max) * 100));
      const text = label || (max === 100 ? `${Math.round(pct)}%` : `${value}/${max}`);
      return h('div', { className: 'ait-card-progress', role: 'progressbar', 'aria-valuenow': Math.round(pct), 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('div', { className: 'ait-card-progress-track' },
          h('div', { className: 'ait-card-progress-fill', style: { width: `${pct}%` } }),
        ),
        h('span', { className: 'ait-card-progress-val' }, text),
      );
    }

    function cardTable(val) {
      if (Array.isArray(val)) {
        const allRows = val.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
        const rows = allRows.slice(0, 4);
        if (!rows.length) return null;
        const cols = [];
        for (const row of rows) {
          for (const key of Object.keys(row)) {
            if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
            if (!cols.includes(key) && cols.length < 5) cols.push(key);
          }
        }
        if (!cols.length) return null;
        const extra = allRows.length - rows.length;
        return h('div', { className: 'ait-card-table-wrap' },
          h('table', { className: 'ait-card-table' },
            h('thead', null, h('tr', null, cols.map((col) => h('th', { key: col }, truncateInline(col, 24))))),
            h('tbody', null, rows.map((row, idx) => h('tr', { key: idx }, cols.map((col) => {
              const cell = Object.prototype.hasOwnProperty.call(row, col) ? row[col] : '';
              return h('td', { key: col }, truncateInline(cell, 48));
            })))),
          ),
          extra > 0 ? h('span', { className: 'ait-declared-more' }, `+${extra}`) : null,
        );
      }
      if (val && typeof val === 'object') {
        const allEntries = Object.entries(val).filter(([key]) => key !== '__proto__' && key !== 'prototype' && key !== 'constructor');
        const entries = allEntries.slice(0, 4);
        if (!entries.length) return null;
        const extra = allEntries.length - entries.length;
        return h('div', { className: 'ait-card-table-wrap' },
          h('table', { className: 'ait-card-table' },
            h('tbody', null, entries.map(([key, item]) => h('tr', { key },
              h('th', null, truncateInline(key, 24)),
              h('td', null, truncateInline(item, 48)),
            ))),
          ),
          extra > 0 ? h('span', { className: 'ait-declared-more' }, `+${extra}`) : null,
        );
      }
      return null;
    }

    function cardKv(val) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
      const allEntries = Object.entries(val).filter(([key]) => key !== '__proto__' && key !== 'prototype' && key !== 'constructor');
      const entries = allEntries.slice(0, 6);
      if (!entries.length) return null;
      const extra = allEntries.length - entries.length;
      return h('div', { className: 'ait-card-kv' },
        entries.map(([key, item]) => h('span', { key, className: 'ait-card-kv-item', title: `${key}: ${item == null ? '' : typeof item === 'object' ? JSON.stringify(item) : String(item)}` },
          h('span', { className: 'ait-card-kv-k' }, truncateInline(key, 20)),
          h('span', { className: 'ait-card-kv-v' }, truncateInline(item, 36)),
        )),
        extra > 0 ? h('span', { className: 'ait-declared-more' }, `+${extra}`) : null,
      );
    }

    function declaredCard(node, nodeTypes) {
      const def = Array.isArray(nodeTypes) ? nodeTypes.find((item) => item?.id === node.type) : null;
      const spec = def?.card;
      if (!spec || spec.version !== 1 || !Array.isArray(spec.fields)) return null;
      const layout = spec.layout === 'grid' ? 'grid' : 'stack';
      const rows = [];
      for (let i = 0; i < spec.fields.length; i += 1) {
        const field = spec.fields[i];
        if (!field || typeof field.label !== 'string' || !Array.isArray(field.path)) continue;
        const val = readSafePath(node, field.path);
        if (val === undefined || val === null || val === '') continue;
        if (Array.isArray(val) && val.length === 0) continue;
        const display = field.display || 'text';
        let content = null;
        if (display === 'media') {
          content = cardMedia(val, field.label);
          if (!content) continue;
        } else if (display === 'image') {
          content = cardImage(val, field.label);
          if (!content) continue;
        } else if (display === 'mindmap') {
          content = mindmap(val);
          if (!content) continue;
        } else if (display === 'code') {
          content = h('pre', { className: 'ait-card-code' }, truncateInline(typeof val === 'string' ? val : JSON.stringify(val, null, 2), 600));
        } else if (display === 'list') {
          const allItems = Array.isArray(val) ? val : [val];
          const items = allItems.slice(0, 4);
          const extra = allItems.length - items.length;
          content = h(React.Fragment, null,
            h('ul', null, items.map((entry, idx) => h('li', { key: idx, title: typeof entry === 'object' ? JSON.stringify(entry) : String(entry) }, truncateInline(entry, 96)))),
            extra > 0 ? h('span', { className: 'ait-declared-more' }, `+${extra}`) : null,
          );
        } else if (display === 'badge') {
          content = h('span', { className: 'ait-declared-badge' }, truncateInline(val, 40));
        } else if (display === 'progress') {
          content = cardProgress(val);
          if (!content) continue;
        } else if (display === 'table') {
          content = cardTable(val);
          if (!content) continue;
        } else if (display === 'markdown') {
          content = h('div', { className: 'ait-card-md ait-md' }, markdownView(truncateInline(typeof val === 'string' ? val : JSON.stringify(val, null, 2), 900)));
        } else if (display === 'kv') {
          content = cardKv(val);
          if (!content) continue;
        } else {
          content = h('p', { className: 'ait-declared-text' }, truncateInline(val, 320));
        }
        const wide = display === 'code' || display === 'mindmap' || display === 'media' || display === 'image' || display === 'list' || display === 'table' || display === 'markdown' || display === 'kv';
        rows.push(h('div', { key: `${field.label}-${i}`, className: `ait-declared-field${wide ? ' is-wide' : ''}` },
          h('dt', null, field.label),
          h('dd', null, content),
        ));
      }
      if (!rows.length) return null;
      return h('dl', { className: `ait-declared-card ${layout}` }, rows);
    }

    function teamChannelFeed(channel) {
      const messages = Array.isArray(channel) ? channel.slice(-2) : [];
      if (!messages.length) return null;
      return h('div', { className: 'ait-team-feed' },
        messages.map((item, idx) => {
          const author = item?.from || item?.author || item?.role || '#';
          const body = item?.text || item?.message || item?.body || '';
          if (!body) return null;
          return h('div', { key: item?.id || idx, className: 'ait-team-msg' },
            h('span', { className: 'ait-team-author' }, author),
            h('span', { className: 'ait-team-text', title: body }, body),
          );
        }),
      );
    }

    function NodeCardBase({
      node,
      t,
      selected,
      count,
      progress,
      upstream,
      onToggleFolder,
      onArrangeFolder = null,
      typeLabel,
      onRetry,
      appearance,
      nodeTypes,
      compact = false,
      activity = null,
      onOpen = null,
      connected = false,
      dimmed = false,
      focusState = '',
      quickBar = null,
      members = null,
      workers = null,
      leadSkills = null,
      statusOverride = '',
      onOpenMember = null,
    }) {
      const cardMembers = Array.isArray(members) ? members : (Array.isArray(node.members) ? node.members : []);
      const cardWorkers = Array.isArray(workers) ? workers : (Array.isArray(node.workers) ? node.workers : []);
      const effectiveStatus = statusOverride || (cardWorkers.some((item) => item.status === 'generating') ? 'generating' : node.status);
      const openMember = onOpenMember || node.onOpenMember;
      const text = truncateInline(node.body || node.prompt || '', 600);
      const stills = Array.isArray(node.images) && node.images.length ? node.images : [];
      const film = node.media?.kind === 'video' ? node.media : null;
      const listed = Boolean(film && stills.some((item) => item === film || (item?.id && film.id && item.id === film.id)));
      const sources = stills.length ? (film && !listed ? [...stills, film] : stills) : node.media ? [node.media] : [];
      const waiting = waitingMedia(effectiveStatus === node.status ? node : { ...node, status: effectiveStatus }, nodeTypes);
      const label = progressLabel(t, progress);
      const accent = cardAccent(appearance);
      const rawMark = appearance && typeof appearance === 'object' && !Array.isArray(appearance) ? appearance.mark : '';
      const trimmedMark = typeof rawMark === 'string' ? rawMark.trim() : '';
      const mark = trimmedMark.length >= 1 && trimmedMark.length <= 8 ? trimmedMark : '';
      const style = accent ? { left: node.x, top: node.y, borderColor: accent } : { left: node.x, top: node.y };
      const def = Array.isArray(nodeTypes) ? nodeTypes.find((item) => item?.id === node.type) : null;
      const kindText = typeof typeLabel === 'function' ? typeLabel(node) : (typeLabel || t(TYPE_KEYS[node.type] || 'typeRecord'));
      const structural = ['lead', 'skill', 'folder', 'team'].includes(node.type);
      const showGenerating = effectiveStatus === 'generating' && !waiting;
      const showError = effectiveStatus === 'error';
      const showDone = effectiveStatus === 'done' && !structural;
      const showSkipped = effectiveStatus === 'skipped' && !structural;
      const showTeam = node.type === 'team';
      const showRetry = !compact && Boolean(onRetry && !node.frozen && !structural && (effectiveStatus === 'error' || effectiveStatus === 'done' || node.review === 'needs-review'));
      const showFoot = showGenerating || showError || showDone || showSkipped || showTeam || showRetry;
      const errorText = showError ? explain(t, node.error, node.error) : '';

      const customRenderer = !compact && !waiting && node.type !== 'folder'
        ? (nodeRenderers.get(def?.card?.renderer) || nodeRenderers.get(node.type) || null)
        : null;
      const isConversation = !compact && !waiting && node.type !== 'folder'
        && (node.type === 'agent' || def?.group === 'agent' || def?.card?.layout === 'conversation');
      const hasDeclaredSpec = !compact && !waiting && node.type !== 'folder' && def?.card?.version === 1 && Array.isArray(def.card.fields);
      const declaredView = hasDeclaredSpec ? declaredCard(node, nodeTypes) : null;

      function renderDetailBody() {
        if (node.type === 'folder' || waiting) return null;
        if (node.type === 'lead') {
          const mounted = Array.isArray(leadSkills) ? leadSkills.filter(Boolean) : [];
          return h('div', { className: 'ait-lead-skills' },
            mounted.length
              ? mounted.slice(0, 6).map((name) => h('span', { key: name, className: 'ait-lead-skill-chip', title: name }, name))
              : h('span', { className: 'ait-lead-skills-empty' }, t('leadSkillsEmpty')),
            mounted.length > 6 ? h('span', { className: 'ait-declared-more' }, `+${mounted.length - 6}`) : null,
          );
        }
        if (customRenderer) return customRenderer({ node, t, activity, onOpen, def, h, Button, Icons, mediaSrc });
        if (isConversation) return conversationCard(effectiveStatus === node.status ? node : { ...node, status: effectiveStatus }, activity, t, onOpen);
        if (hasDeclaredSpec) return declaredView;

        const allImages = sources.length > 1 && sources.every((media) => media.kind !== 'video' && media.kind !== 'audio');
        const mediaElements = allImages
          ? h('div', { className: 'ait-image-grid' },
            sources.slice(0, 4).map((media, index) => h('img', { key: media.id || index, className: 'ait-media', alt: '', src: mediaSrc(media), loading: 'lazy', decoding: 'async' })),
          )
          : sources.map((media, index) => media.kind === 'video'
            ? h('video', {
              key: media.id || index,
              className: 'ait-media',
              src: mediaSrc(media),
              ...(node.poster?.id && (media === node.media || (media?.id && media.id === node.media?.id)) ? { poster: mediaSrc(node.poster) } : {}),
              controls: true,
              playsInline: true,
              preload: 'metadata',
              onPointerDown: (event) => event.stopPropagation(),
            })
            : media.kind === 'audio'
              ? h('audio', {
                key: media.id || index,
                className: 'ait-media',
                src: mediaSrc(media),
                controls: true,
                preload: 'metadata',
                onPointerDown: (event) => event.stopPropagation(),
              })
              : h('img', { key: media.id || index, className: 'ait-media', alt: '', src: mediaSrc(media), loading: 'lazy', decoding: 'async' }));

        let textContent = null;
        if (node.type === 'team') {
          textContent = h(React.Fragment, null,
            teamChannelFeed(node.channel),
            text ? h('p', { className: 'ait-excerpt' }, text) : null,
          );
        } else if (text) {
          textContent = h('p', { className: 'ait-excerpt' }, text);
        }

        return h(React.Fragment, null, mediaElements, textContent);
      }

      function renderCompactMedia() {
        if (node.type === 'folder' || waiting || !sources.length) return null;
        const first = sources[0];
        if (first.kind === 'video') {
          const poster = node.poster?.id ? mediaSrc(node.poster) : '';
          return poster ? h('img', { className: 'ait-media', alt: '', src: poster, loading: 'lazy', decoding: 'async' }) : null;
        }
        return h('img', { className: 'ait-media', alt: '', src: mediaSrc(first), loading: 'lazy', decoding: 'async' });
      }

      const rawTitle = String(node.title || '').trim();
      const showKind = !(rawTitle && rawTitle === String(kindText || '').trim());
      const singularNode = t('nodeCountSingular');
      const folderCountLabel = count
        ? `${count} ${count === 1 ? (singularNode && singularNode !== 'nodeCountSingular' ? singularNode : 'node') : t('fileCount')}`
        : t('emptyFolder');
      return h('article', {
        className: `ait-node${wideVideoCard(node, nodeTypes) ? ' video' : ''}${selected ? ' selected' : ''}${node.type === 'folder' ? ' reserved ait-folder' : ''}${compact ? ' compact' : ''}${connected ? ' is-connected' : ''}${dimmed ? ' is-dimmed' : ''}${focusState === 'active' ? ' is-focus-target' : focusState === 'context' ? ' is-focus-context' : focusState === 'fading' ? ' is-focus-fading' : ''}`,
        'data-node': node.id,
        'data-node-type': node.type,
        'data-status': effectiveStatus || 'idle',
        ...(accent && isDarkAccent(accent) ? { 'data-dark-accent': '1' } : {}),
        style,
      },
        selected && quickBar ? quickBar : null,
        upstream && progress ? h('span', { className: 'ait-upstream-bar', title: label }, h('span', { style: { width: `${progress.percent}%` } })) : null,
        h('button', { className: 'ait-port in', type: 'button', 'data-port': 'left', 'data-node': node.id, 'aria-label': 'left' }),
        h('button', { className: 'ait-port out', type: 'button', 'data-port': 'right', 'data-node': node.id, 'aria-label': 'right' }),
        h('header', { className: 'ait-node-h' },
          showKind ? h('span', { className: 'ait-kind', ...(accent ? { style: { color: accent } } : {}) }, kindText) : null,
          mark ? h('span', { className: 'ait-node-mark' }, mark) : null,
          h('span', { className: 'ait-node-title', ...(accent ? { style: { color: accent } } : {}) }, node.title || kindText),
          node.paused ? h('span', { className: 'ait-lock is-paused', title: t('nodePause') }, Icons?.pause ? h(Icons.pause, { size: 11 }) : null, t('nodePause')) : null,
          node.frozen ? h('span', { className: 'ait-lock is-frozen', title: t('frozen') }, Icons?.lock ? h(Icons.lock, { size: 11 }) : null, t('frozen')) : null,
          node.review === 'needs-review' ? h('span', { className: 'ait-lock is-review', title: t('needsReview') }, Icons?.alert ? h(Icons.alert, { size: 11 }) : null, t('needsReview')) : null,
        ),
        h('div', { className: `ait-node-b${node.type === 'folder' ? ' ait-folder-b' : ''}` },
          !compact && node.type === 'folder' ? h('div', { className: 'ait-folder-head' },
            h('span', { className: 'ait-folder-mark', 'aria-hidden': true }),
            h('span', { className: 'ait-folder-count' }, folderCountLabel),
            count > 0 && typeof onArrangeFolder === 'function' ? h(Button, {
              variant: 'outline', size: 'sm',
              className: 'ait-folder-arrange',
              type: 'button',
              title: t('arrangeFolder'),
              onPointerDown: (event) => event.stopPropagation(),
              onClick: (event) => { event.stopPropagation(); onArrangeFolder(node.id); },
            }, Icons?.arrange ? h(Icons.arrange, { size: 12 }) : null, t('arrangeFolder')) : null,
            h(Button, {
              variant: 'outline', size: 'sm',
              className: 'ait-folder-toggle',
              type: 'button',
              onPointerDown: (event) => event.stopPropagation(),
              onClick: (event) => { event.stopPropagation(); onToggleFolder?.(node.id); },
            }, node.collapsed ? t('openFolder') : t('collapseFolder')),
          ) : null,
          compact && node.type === 'folder' ? h('span', { className: 'ait-folder-count' }, folderCountLabel) : null,
          waiting ? h('div', { className: 'ait-skeleton', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.floor(progress?.percent || 0), 'aria-label': label },
            h('span', { className: 'ait-skeleton-bar' }, h('span', { style: { width: `${progress?.percent || 0}%` } })),
            h('span', { className: 'ait-skeleton-body' },
              h('span', { className: 'ait-skeleton-block' }),
              h('span', { className: 'ait-skeleton-line' }),
              h('span', { className: 'ait-skeleton-line short' }),
              h('span', { className: 'ait-skeleton-label' }, label || t('statusGenerating')),
            ),
          ) : null,
          compact ? renderCompactMedia() : renderDetailBody(),
          !compact && cardWorkers.length ? h('p', { className: 'ait-worker-names' }, cardWorkers.map((item) => String(item.title || '').split('·').pop().trim() || item.title).join('、')) : null,
          !compact && node.type === 'folder' && !node.collapsed && cardMembers.length ? h('div', { className: 'ait-folder-files' },
            cardMembers.map((member) => h(Button, {
              variant: 'ghost', size: 'sm', key: member.id,
              className: 'ait-folder-file',
              type: 'button',
              onPointerDown: (event) => event.stopPropagation(),
              onClick: (event) => { event.stopPropagation(); openMember?.(member.id); },
            },
              h('span', { className: 'ait-folder-file-kind' }, t(TYPE_KEYS[member.type] || 'typeRecord')),
              h('span', { className: 'ait-folder-file-title' }, member.title || t(TYPE_KEYS[member.type] || 'typeRecord')),
            )),
          ) : null,
          showFoot ? h('footer', { className: 'ait-node-foot' },
            h('span', { className: 'ait-node-foot-meta' },
              showGenerating ? h('span', { className: 'ait-status generating' }, h('span', { className: 'ait-status-dot', 'aria-hidden': true }), t('statusGenerating')) : null,
              showError ? h('span', { className: 'ait-status error', title: errorText }, h('span', { className: 'ait-status-dot', 'aria-hidden': true }), errorText) : null,
              !showGenerating && !showError && showDone ? h('span', { className: 'ait-status done' }, h('span', { className: 'ait-status-dot', 'aria-hidden': true }), t('statusDone')) : null,
              !showGenerating && !showError && !showDone && showSkipped ? h('span', { className: 'ait-status skipped' }, h('span', { className: 'ait-status-dot', 'aria-hidden': true }), t('statusSkipped')) : null,
              showTeam ? h('span', { className: 'ait-team-chip' }, `${t('teamChannel')}${node.channel?.length ? ` ${node.channel.length}` : ''}`) : null,
            ),
            showRetry ? h(Button, {
              className: 'ait-retry-btn',
              variant: effectiveStatus === 'error' ? 'outline' : 'ghost',
              size: 'sm',
              type: 'button',
              onPointerDown: (event) => event.stopPropagation(),
              onClick: (event) => { event.stopPropagation(); onRetry(node.id); },
            }, t('retryNode')) : null,
          ) : null,
        ),
      );
    }

    function sameProgress(left, right) {
      if (left === right) return true;
      if (!left || !right) return false;
      return Math.floor(left.percent) === Math.floor(right.percent) && left.overtime === right.overtime && Math.floor(left.elapsed / 60) === Math.floor(right.elapsed / 60);
    }

    function sameActivity(left, right) {
      if (left === right) return true;
      if (!left || !right) return false;
      const leftTool = typeof left.tool === 'string' ? left.tool : left.tool?.name || '';
      const rightTool = typeof right.tool === 'string' ? right.tool : right.tool?.name || '';
      return left.text === right.text && left.sessionId === right.sessionId && left.streaming === right.streaming && leftTool === rightTool && (left.steps || 0) === (right.steps || 0);
    }

    function sameNodeCardProps(prev, next) {
      return prev.node === next.node
        && prev.selected === next.selected
        && prev.count === next.count
        && prev.upstream === next.upstream
        && prev.compact === next.compact
        && prev.connected === next.connected
        && prev.dimmed === next.dimmed
        && prev.focusState === next.focusState
        && prev.typeLabel === next.typeLabel
        && prev.appearance === next.appearance
        && prev.nodeTypes === next.nodeTypes
        && prev.quickBar === next.quickBar
        && prev.members === next.members
        && prev.workers === next.workers
        && prev.leadSkills === next.leadSkills
        && prev.statusOverride === next.statusOverride
        && Boolean(prev.onRetry) === Boolean(next.onRetry)
        && Boolean(prev.onOpen) === Boolean(next.onOpen)
        && Boolean(prev.onToggleFolder) === Boolean(next.onToggleFolder)
        && Boolean(prev.onArrangeFolder) === Boolean(next.onArrangeFolder)
        && sameProgress(prev.progress, next.progress)
        && sameActivity(prev.activity, next.activity);
    }

    const NodeCard = typeof React.memo === 'function' ? React.memo(NodeCardBase, sameNodeCardProps) : NodeCardBase;

    function ContextEditor({ t, node, nodes, onChange, compact = false, advanced = false }) {
      const context = contextDefaults(node.context);
      const patch = (value) => onChange({ context: { ...context, ...value } });
      const toggle = (key, id, checked) => patch({ [key]: checked ? [...new Set([...context[key], id])] : context[key].filter((value) => value !== id) });
      const candidates = nodes.filter((item) => item.id !== node.id && !item.templateId);
      const choices = (key, label) => h('fieldset', { className: 'ait-context-sources' },
        h('legend', null, label),
        candidates.length ? candidates.map((item) => h(Checkbox, {
          key: item.id, label: item.title || item.id, checked: context[key].includes(item.id),
          onChange: (checked) => toggle(key, item.id, checked),
        })) : h('span', { className: 'ait-note' }, t('contextEmpty')),
      );
      return h('div', { className: 'ait-context-editor ait-field wide' },
        !advanced ? h('label', { className: 'ait-field' }, t('contextMaterials'), enumSelect(context.mode, [['linked', t('contextLinked')], ['explicit', t('contextExplicit')], ['none', t('contextNone')]], (mode) => patch({ mode }))) : null,
        !advanced && context.mode === 'explicit' ? choices('nodeIds', t('contextSources')) : null,
        compact ? h('p', { className: 'ait-note' }, context.mode === 'linked' ? t('contextLinkedHint') : t('contextMaterialHint')) : h(React.Fragment, null,
          context.mode !== 'none' ? choices('excludeNodeIds', t('contextExclude')) : null,
          h('label', { className: 'ait-field' }, t('contextSession'), enumSelect(context.session, [['fresh', t('contextFresh')], ['reuse', t('contextReuse')]], (session) => patch({ session }))),
          context.session === 'reuse' ? h('p', { className: 'ait-note' }, t('contextReuseHint')) : null,
          h('label', { className: 'ait-field' }, t('contextBudget'), h(Input, { className: 'ait-native-input', type: 'number', min: 512, max: 200000, step: 1, value: context.maxChars, onChange: (event) => patch({ maxChars: Math.min(200000, Math.max(512, Number(event.target.value) || 64000)) }) })),
          h('label', { className: 'ait-field' }, t('sourceBudget'), h(Input, { className: 'ait-native-input', type: 'number', min: 512, max: 200000, step: 1, value: context.maxSourceChars, onChange: (event) => patch({ maxSourceChars: Math.min(200000, Math.max(512, Number(event.target.value) || 64000)) }) })),
          ...[['includeTarget', 'contextTarget'], ['includeSkills', 'contextSkills'], ['includeTeam', 'contextTeam']].map(([key, label]) => h(Checkbox, { key, label: t(label), checked: context[key], onChange: (checked) => patch({ [key]: checked }) })),
        ),
      );
    }

    function inspectorFields(menu, node) {
      const technical = new Set(['role', 'dispatch', 'checks', 'thinking', 'folder', 'output', 'data']);
      const preferred = Array.isArray(menu.primaryFields) ? new Set(menu.primaryFields) : null;
      const advanced = new Set(menu.advancedFields || []);
      const primary = [];
      const expert = [];
      for (const name of menu.fields || []) {
        const value = name === 'data' ? node.data : node[name] ?? node.data?.[name];
        const structured = value !== null && typeof value === 'object' && name !== 'context';
        (technical.has(name) || advanced.has(name) || structured || (preferred && !preferred.has(name)) ? expert : primary).push(name);
      }
      return { primary, advanced: expert };
    }

    function DataField({ name, value, t, onChange }) {
      const [draft, setDraft] = useState(() => JSON.stringify(value, null, 2));
      const [error, setError] = useState(false);
      useEffect(() => { setDraft(JSON.stringify(value, null, 2)); setError(false); }, [value]);
      if (typeof value === 'boolean') return h('div', { className: 'ait-field wide ait-check-field' }, h(Checkbox, { label: name, checked: value, onChange }));
      if (typeof value === 'number') return h('label', { className: 'ait-field' }, name, h(Input, { className: 'ait-native-input', type: 'number', value, onChange: (event) => { const next = Number(event.target.value); if (Number.isFinite(next)) onChange(next); } }));
      const structured = value !== null && typeof value === 'object';
      return h('label', { className: 'ait-field wide' }, name,
        h('textarea', { className: 'ait-text', value: structured ? draft : value ?? '', 'aria-label': name, onChange: (event) => {
          if (!structured) { onChange(event.target.value); return; }
          setDraft(event.target.value);
          try { const next = JSON.parse(event.target.value); onChange(next); setError(false); }
          catch { setError(true); }
        } }),
        error ? h('span', { className: 'ait-error', role: 'alert' }, t('invalidJson')) : null,
      );
    }

    function emptyConfigValue(field) {
      if (!field) return '';
      if (field.kind === 'object') return Object.fromEntries((field.fields || []).map((item) => [item.key, emptyConfigValue(item)]));
      if (field.kind === 'list') return [];
      if (field.kind === 'enum') return Array.isArray(field.values) ? field.values[0] : '';
      if (field.kind === 'number') return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, 0));
      return field.kind === 'boolean' ? false : '';
    }

    function configField(field, current, write, t, depth = 0) {
      if (!field || depth > 2) return null;
      const label = field.label;
      if (field.kind === 'object') {
        const value = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
        return h('fieldset', { key: field.key, className: 'ait-config-group' },
          h('legend', null, label),
          (field.fields || []).map((child) => configField(child, value[child.key], (next) => write({ ...value, [child.key]: next }), t, depth + 1)),
        );
      }
      if (field.kind === 'list') {
        const value = Array.isArray(current) ? current : [];
        const maxItems = field.maxItems || 16;
        return h('fieldset', { key: field.key, className: 'ait-config-group' },
          h('legend', null, label),
          value.map((item, index) => h('div', { key: index, className: 'ait-config-list-item' },
            configField(
              { ...field.items, key: `${field.key}-${index}`, label: `${label} ${index + 1}` },
              item,
              (next) => write(value.map((prior, itemIndex) => (itemIndex === index ? next : prior))),
              t,
              depth + 1,
            ),
            h(Button, {
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'aria-label': `${t('removeConfigItem')} ${label} ${index + 1}`,
              onClick: () => write(value.filter((_, itemIndex) => itemIndex !== index)),
            }, t('removeConfigItem')),
          )),
          h(Button, {
            variant: 'outline',
            size: 'sm',
            type: 'button',
            disabled: value.length >= maxItems,
            onClick: () => { if (value.length < maxItems) write([...value, emptyConfigValue(field.items)]); },
          }, t('addConfigItem')),
        );
      }
      if (field.kind === 'boolean') {
        return h('div', { key: field.key, className: 'ait-field wide ait-check-field' },
          h(Checkbox, { label, checked: current === true, onChange: (checked) => write(checked === true) }),
        );
      }
      if (field.kind === 'number') {
        return h('label', { key: field.key, className: 'ait-field' }, label,
          h(Input, {
            className: 'ait-native-input',
            type: 'number',
            value: typeof current === 'number' ? current : '',
            min: field.min,
            max: field.max,
            'aria-label': label,
            onChange: (event) => {
              const next = Number(event.target.value);
              if (event.target.value !== '' && Number.isFinite(next) && next >= (field.min ?? -Infinity) && next <= (field.max ?? Infinity)) write(next);
            },
          }),
        );
      }
      if (field.kind === 'string') {
        return h('label', { key: field.key, className: 'ait-field' }, label,
          h(Input, {
            className: 'ait-native-input',
            type: 'text',
            value: typeof current === 'string' ? current : '',
            maxLength: field.maxLength,
            'aria-label': label,
            onChange: (event) => {
              if (field.maxLength === undefined || event.target.value.length <= field.maxLength) write(event.target.value);
            },
          }),
        );
      }
      if (field.kind === 'enum') {
        return h('label', { key: field.key, className: 'ait-field' }, label, h(MenuSelect, {
          label,
          value: field.values.includes(current) ? current : '',
          onChange: (value) => { if (field.values.includes(value)) write(value); },
          options: field.values.map((item) => ({ value: item, label: item })),
        }));
      }
      return null;
    }

    function dockCloseButton(t, onClose) {
      return h(Button, {
        className: 'ait-dock-close',
        variant: 'ghost',
        size: 'sm',
        type: 'button',
        'aria-label': t('actClose'),
        title: t('actClose'),
        onClick: onClose,
      }, Icons?.close ? h(Icons.close, { size: 14 }) : t('actClose'));
    }

    function Inspector(props) {
      const { readOnly = false, t, node, nodes, models, defaultModel, preview, onChange, onClose, onDelete, onGenerate, onPreview, onDiscuss, onRetry, nodeTypes, agentRoles, agentRoleDefinitions } = props;
      const listedDef = Array.isArray(nodeTypes) ? nodeTypes.find((item) => item?.id === node.type) : null;
      if (readOnly) return h('aside', { className: 'ait-dock is-readonly', 'aria-label': node.title || t('prompt'), onPointerDown: (event) => event.stopPropagation() },
        h('header', { className: 'ait-dock-h' },
          h('div', { className: 'ait-dock-title-wrap' },
            h('span', { className: 'ait-kicker', 'data-node-type': node.type }, typeLabel(t, listedDef, node.type)),
            dockCloseButton(t, onClose),
          ),
          h('strong', { className: 'ait-dock-readonly-title' }, node.title || typeLabel(t, listedDef, node.type)),
        ),
        h('div', { className: 'ait-dock-controls' },
          h('p', { className: 'ait-dock-notice ait-note' }, t('workflowGraphLocked')),
          node.body || node.prompt ? h('label', { className: 'ait-field wide' }, t('body'), h('textarea', { className: 'ait-text', readOnly: true, value: node.body || node.prompt, 'aria-label': t('body') })) : null,
          node.error ? h('p', { className: 'ait-error', role: 'alert' }, node.error) : null,
          h(AdvancedSection, { title: t('runEvidence') }, h('pre', { className: 'ait-pre' }, JSON.stringify({ context: node.context, output: node.output, runs: node.runs }, null, 2))),
        ),
        h('footer', { className: 'ait-dock-actions' },
          h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: onPreview }, t('actPreview')),
          h('span', { className: 'ait-dock-spacer' }),
          h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: onClose }, t('actClose')),
        ),
      );
      const textModel = (models || []).filter((item) => item.id);
      const listed = listedDef?.menu ? listedDef : null;
      const sourceMenu = listed?.menu || NODE_MENUS[node.type] || { fields: ['prompt', 'body'], actions: ['preview', 'delete'] };
      const isAgent = node.type === 'agent' || listed?.group === 'agent';
      const roleDefinition = agentRoleDefinitions?.find((item) => item.id === node.role);
      const canRunCheck = roleDefinition ? !roleDefinition.retired && roleDefinition.tools?.includes('run_check') : !['writer', 'reviewer'].includes(node.role || 'writer');
      const configByKey = new Map();
      if (Array.isArray(listed?.configFields)) {
        for (const field of listed.configFields) {
          if (!field || typeof field.key !== 'string' || configByKey.has(field.key)) continue;
          if (!['string', 'number', 'boolean', 'enum', 'object', 'list'].includes(field.kind)) continue;
          if (typeof field.label !== 'string' || !field.label) continue;
          if (field.kind === 'enum') {
            if (!Array.isArray(field.values) || field.values.some((item) => typeof item !== 'string')) continue;
            configByKey.set(field.key, { key: field.key, label: field.label, kind: field.kind, values: field.values.slice() });
            continue;
          }
          configByKey.set(field.key, field);
        }
      }
      const menu = {
        ...sourceMenu,
        fields: [...new Set([...(isAgent ? ['body', 'model', 'thinking', 'context'] : []), ...(sourceMenu.fields || []), ...configByKey.keys()])],
        actions: sourceMenu.actions || [],
      };
      const sent = preview || node.lastRequest?.prompt || '';
      const folderField = h('label', { className: 'ait-field wide' }, t('typeFolder'), h(MenuSelect, {
        label: t('typeFolder'),
        value: node.folderId || '',
        onChange: (folderId) => onChange({ folderId }),
        options: [{ value: '', label: t('noFolder') }, ...nodes.filter((item) => item.type === 'folder').map((folder) => ({ value: folder.id, label: folder.title || t('typeFolder') }))],
      }));
      const textField = (label, key) => h('label', { className: 'ait-field wide' }, label, h('textarea', { className: 'ait-text', value: node[key] || '', 'aria-label': label, onChange: (event) => onChange({ [key]: event.target.value }) }));
      const fields = {
        folder: () => folderField,
        prompt: () => textField(t('prompt'), 'prompt'),
        body: () => textField(t('body'), 'body'),
        context: () => h(ContextEditor, { t, node, nodes, onChange, compact: true }),
        data: () => h(DataField, { name: t('expertData'), value: node.data || {}, t, onChange: (data) => { if (data && typeof data === 'object' && !Array.isArray(data)) onChange({ data }); } }),
        output: () => h('label', { className: 'ait-field wide' }, t('nodeOutput'), h('pre', { className: 'ait-pre' }, JSON.stringify(node.output || {}, null, 2))),
        caption: () => textField(t('caption'), 'body'),
        frozen: () => h('div', { className: 'ait-field wide ait-check-field' }, h(Checkbox, { label: t('frozen'), checked: node.frozen === true, onChange: (checked) => onChange({ frozen: checked }) })),
        dispatch: () => h('label', { className: 'ait-field wide' }, t('dispatch'), enumSelect(node.dispatch === 'split' ? 'split' : 'shared', [['shared', t('dispatchShared')], ['split', t('dispatchSplit')]], (dispatch) => onChange({ dispatch }))),
        role: () => h('label', { className: 'ait-field' }, t('agentRole'), h(MenuSelect, { label: t('agentRole'), value: node.role || 'writer', options: roleOptions(t, agentRoles, node.role), onChange: (role) => onChange({ role }) })),
        checks: () => canRunCheck ? h('label', { className: 'ait-field wide' }, t('checks'), h('textarea', { className: 'ait-text', value: (node.checks || []).join('\n'), onChange: (event) => onChange({ checks: event.target.value.split('\n').map((item) => item.trim()).filter(Boolean).slice(0, 4) }) })) : null,
        model: () => h('label', { className: 'ait-field wide' }, t('model'), h(MenuSelect, {
          label: t('model'),
          value: node.provider && node.model ? `${node.provider}::${node.model}` : '',
          onChange: (next) => { const [provider, model] = next.split('::'); onChange({ provider: provider || '', model: model || '' }); },
          options: [{ value: '', label: defaultModel ? defaultModel.model : t('followDefault') }, ...textModel.map((model) => ({ value: `${model.provider}::${model.id}`, label: model.name || model.id }))],
        })),
        thinking: () => h('label', { className: 'ait-field' }, t('thinking'), thinkingSelect(t, node.thinking, (thinking) => onChange({ thinking }))),
      };
      const actions = {
        fold: () => h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: () => onChange({ collapsed: !node.collapsed }) }, node.collapsed ? t('actOpen') : t('actFold')),
        generate: () => h(Button, { variant: 'primary', size: 'sm', type: 'button', onClick: onGenerate, disabled: node.status === 'generating' }, t('actGenerate')),
        preview: () => h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: onPreview }, t('actPreview')),
        discuss: () => h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: () => onDiscuss(node) }, t('actDiscuss')),
        delete: () => h(Button, { variant: 'ghost', size: 'sm', className: 'ait-danger', type: 'button', onClick: onDelete }, t('actDelete')),
      };
      const sections = inspectorFields(menu, node);
      const renderField = (name) => {
        if (Object.prototype.hasOwnProperty.call(fields, name)) return h(React.Fragment, { key: name }, fields[name]());
        const declared = configByKey.get(name);
        const canonical = !declared && Object.prototype.hasOwnProperty.call(node, name) && name !== 'data';
        const current = canonical ? node[name] : node.data?.[name];
        const write = (value) => onChange(canonical ? { [name]: value } : { data: { ...(node.data || {}), [name]: value } });
        if (declared) return configField(declared, current, write, t, 0);
        return h(DataField, { key: `${node.id}:${name}`, name, value: current, t, onChange: write });
      };
      const mainActions = menu.actions.filter((name) => name !== 'delete');
      const hasDelete = menu.actions.includes('delete');
      return h('aside', { className: 'ait-dock', 'aria-label': t('prompt'), onPointerDown: (event) => event.stopPropagation() },
        h('header', { className: 'ait-dock-h' },
          h('div', { className: 'ait-dock-title-wrap' },
            h('span', { className: 'ait-kicker', 'data-node-type': node.type }, typeLabel(t, listedDef, node.type)),
            dockCloseButton(t, onClose),
          ),
          h(Input, { className: 'ait-native-title', value: node.title, placeholder: t('name'), 'aria-label': t('name'), onChange: (event) => onChange({ title: event.target.value }) }),
        ),
        h('div', { className: 'ait-dock-controls' },
          h('div', { className: 'ait-inspector-primary' }, sections.primary.map(renderField)),
          ['lead', 'skill', 'folder', 'team'].includes(node.type) ? null : h('div', { className: 'ait-dock-toggle-row' },
            h(Checkbox, { label: t('nodePause'), checked: node.paused === true, onChange: (checked) => onChange({ paused: checked }) }),
          ),
          h(AdvancedSection, { title: t('advanced') },
            sections.advanced.map(renderField),
            isAgent ? h(ContextEditor, { t, node, nodes, onChange, advanced: true }) : null,
            isAgent ? h('label', { className: 'ait-field wide' }, t('report'), enumSelect(node.report === 'always' || node.report === 'never' ? node.report : 'auto', [['auto', t('reportAuto')], ['always', t('reportAlways')], ['never', t('reportNever')]], (report) => onChange({ report }))) : null,
            listed?.id && !menu.fields.includes('data') && !['lead', 'skill', 'folder'].includes(node.type) ? h(DataField, { name: t('expertData'), value: node.data || {}, t, onChange: (data) => { if (data && typeof data === 'object' && !Array.isArray(data)) onChange({ data }); } }) : null,
            sent && menu.actions.includes('preview') ? h('label', { className: 'ait-field wide' }, t('sentPrompt'), h('textarea', { className: 'ait-text', readOnly: true, value: sent })) : null,
          ),
        ),
        h('footer', { className: 'ait-dock-actions' },
          mainActions.map((name) => actions[name] ? h(React.Fragment, { key: name }, actions[name]()) : null),
          onRetry && !node.frozen && !['lead', 'skill', 'folder', 'team'].includes(node.type) ? h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: onRetry }, t('retryNode')) : null,
          h('span', { className: 'ait-dock-spacer' }),
          hasDelete ? actions.delete() : null,
          h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: onClose }, t('actClose')),
        ),
      );
    }

    function EdgeInspector({ t, edge, edgeTypes = [], loop = false, onChange, onDelete, onClose }) {
      const roles = [
        ['source', t('roleSource')],
        ['skill', t('roleSkill')],
        ['target', t('roleTarget')],
        ...(loop || edge.role === 'feedback' ? [['feedback', t('roleFeedback')]] : []),
      ];
      const typed = Array.isArray(edgeTypes) ? edgeTypes.filter((item) => item && typeof item.id === 'string' && item.id && (loop || item.role !== 'feedback')) : [];
      const typedById = new Map(typed.map((item) => [item.id, item]));
      const options = [
        ...roles.map(([value, label]) => ({ value, label })),
        ...typed.map((item) => ({ value: item.id, label: item.label || item.id })),
      ];
      const currentValue = edge.type && typedById.has(edge.type) ? edge.type : (edge.role || 'source');
      return h('aside', { className: 'ait-dock ait-edge-dock', 'aria-label': t('edgeRole'), onPointerDown: (event) => event.stopPropagation() },
        h('header', { className: 'ait-dock-h' },
          h('div', { className: 'ait-dock-title-wrap' },
            h('span', { className: 'ait-kicker' }, t('edgeRole')),
            dockCloseButton(t, onClose),
          ),
        ),
        h('div', { className: 'ait-dock-controls' },
          h('div', { className: 'ait-inspector-primary' },
            h('label', { className: 'ait-field wide' }, t('edgeRole'), h(MenuSelect, {
              label: t('edgeRole'),
              value: currentValue,
              onChange: (selectedValue) => {
                const definition = typedById.get(selectedValue);
                if (definition) {
                  const role = definition.role || 'source';
                  onChange({ role, type: definition.id, scope: 'global' });
                  return;
                }
                onChange({ role: selectedValue, type: '', scope: 'global' });
              },
              options,
            })),
          ),
          edge.role === 'target' ? h(AdvancedSection, { title: t('advanced') },
            h('label', { className: 'ait-field' }, t('writePriority'), h(Input, { className: 'ait-native-input', type: 'number', value: edge.priority || 0, onChange: (event) => onChange({ priority: Number(event.target.value) }) })),
            h('label', { className: 'ait-field' }, t('loopLimit'), h(Input, { className: 'ait-native-input', type: 'number', min: 1, max: 99, value: edge.loopLimit || 1, onChange: (event) => onChange({ loopLimit: Number(event.target.value) }) })),
          ) : null,
        ),
        h('footer', { className: 'ait-dock-actions' },
          typeof onDelete === 'function' ? h(Button, { variant: 'ghost', size: 'sm', className: 'ait-danger', type: 'button', onClick: onDelete }, t('actDelete')) : null,
          h('span', { className: 'ait-dock-spacer' }),
          h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: onClose }, t('actClose')),
        ),
      );
    }

    function inlineMarkdown(text, key) {
      const source = String(text || '');
      const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))|(\*[^*\n]+\*)/g;
      const nodes = [];
      let cursor = 0;
      let match = pattern.exec(source);
      while (match) {
        if (match.index > cursor) nodes.push(source.slice(cursor, match.index));
        const token = match[0];
        if (token.startsWith('`')) nodes.push(h('code', { key: `${key}-c${match.index}` }, token.slice(1, -1)));
        else if (token.startsWith('**')) nodes.push(h('strong', { key: `${key}-b${match.index}` }, token.slice(2, -2)));
        else if (token.startsWith('[')) {
          const linked = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
          nodes.push(h('a', { key: `${key}-a${match.index}`, href: linked[2], target: '_blank', rel: 'noreferrer' }, linked[1]));
        } else nodes.push(h('em', { key: `${key}-i${match.index}` }, token.slice(1, -1)));
        cursor = match.index + token.length;
        match = pattern.exec(source);
      }
      if (cursor < source.length) nodes.push(source.slice(cursor));
      return nodes;
    }

    function markdownView(text) {
      const source = String(text || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/\r\n/g, '\n');
      const lines = source.split('\n');
      const blocks = [];
      let index = 0;
      const blockStart = (line) => /^(#{1,6}\s|```|>\s?|\s*[-*]\s|\s*\d+\.\s|\|)/.test(line) || /^---+$/.test(line.trim());
      while (index < lines.length) {
        const line = lines[index];
        if (!line.trim()) { index += 1; continue; }
        if (line.startsWith('```')) {
          const code = [];
          index += 1;
          while (index < lines.length && !lines[index].startsWith('```')) { code.push(lines[index]); index += 1; }
          if (index < lines.length) index += 1;
          blocks.push(h('pre', { key: `code-${blocks.length}`, className: 'ait-md-code' }, h('code', null, code.join('\n'))));
          continue;
        }
        const heading = line.match(/^(#{1,6})\s+(.+)$/);
        if (heading) {
          blocks.push(h(`h${Math.min(heading[1].length, 4)}`, { key: `h-${blocks.length}`, className: 'ait-md-h' }, inlineMarkdown(heading[2], `h${blocks.length}`)));
          index += 1;
          continue;
        }
        if (/^---+$/.test(line.trim())) {
          blocks.push(h('hr', { key: `hr-${blocks.length}`, className: 'ait-md-hr' }));
          index += 1;
          continue;
        }
        if (line.startsWith('|') && index + 1 < lines.length && /^\|?\s*:?-{3,}:?/.test(lines[index + 1])) {
          const cells = (row) => row.split('|').slice(1, -1).map((cell) => cell.trim());
          const header = cells(line);
          index += 2;
          const rows = [];
          while (index < lines.length && lines[index].startsWith('|')) { rows.push(cells(lines[index])); index += 1; }
          blocks.push(h('table', { key: `table-${blocks.length}`, className: 'ait-md-table' },
            h('thead', null, h('tr', null, header.map((cell, cellIndex) => h('th', { key: cellIndex }, inlineMarkdown(cell, `th${blocks.length}-${cellIndex}`))))),
            h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex }, row.map((cell, cellIndex) => h('td', { key: cellIndex }, inlineMarkdown(cell, `td${blocks.length}-${rowIndex}-${cellIndex}`)))))),
          ));
          continue;
        }
        if (/^>\s?/.test(line)) {
          const quote = [];
          while (index < lines.length && /^>\s?/.test(lines[index])) { quote.push(lines[index].replace(/^>\s?/, '')); index += 1; }
          blocks.push(h('blockquote', { key: `q-${blocks.length}`, className: 'ait-md-quote' }, inlineMarkdown(quote.join('\n'), `q${blocks.length}`)));
          continue;
        }
        if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
          const ordered = /^\s*\d+\.\s+/.test(line);
          const items = [];
          while (index < lines.length && (ordered ? /^\s*\d+\.\s+/.test(lines[index]) : /^\s*[-*]\s+/.test(lines[index]))) {
            const match = lines[index].match(ordered ? /^(\s*)\d+\.\s+(.*)$/ : /^(\s*)[-*]\s+(.*)$/);
            const indent = Math.min(3, Math.floor((match?.[1] || '').replace(/\t/g, '  ').length / 2));
            items.push({ indent, text: match?.[2] || '' });
            index += 1;
          }
          blocks.push(h(ordered ? 'ol' : 'ul', { key: `list-${blocks.length}`, className: 'ait-md-list' }, items.map((item, itemIndex) => h('li', {
            key: itemIndex,
            style: item.indent ? { marginLeft: item.indent * 16 } : undefined,
          }, inlineMarkdown(item.text, `li${blocks.length}-${itemIndex}`)))));
          continue;
        }
        const paragraph = [];
        while (index < lines.length && lines[index].trim() && !blockStart(lines[index])) { paragraph.push(lines[index]); index += 1; }
        blocks.push(h('p', { key: `p-${blocks.length}` }, inlineMarkdown(paragraph.join('\n'), `p${blocks.length}`)));
      }
      return blocks;
    }

    function workerChevron() {
      if (Icons?.chevronRight) return h(Icons.chevronRight, { size: 14 });
      return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M6 3.5L10.5 8L6 12.5', stroke: 'currentColor', strokeWidth: '1.5', strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function PreviewDialog({ t, preview, onClose, onOpen }) {
      const [stillIdx, setStillIdx] = useState(0);
      const [copied, setCopied] = useState(false);
      const labelOr = (key, fallback) => {
        const value = t(key);
        return !value || value === key ? fallback : value;
      };
      const agents = Array.isArray(preview.workers) ? preview.workers : null;
      const parsedMedia = (preview.media || []).map((media) => {
        const entry = safeMediaEntry(media);
        return entry ? { ...entry, id: media?.id || '' } : null;
      }).filter(Boolean);
      const images = parsedMedia.filter((media) => media.kind === 'image');
      const videos = parsedMedia.filter((media) => media.kind === 'video');
      const audios = parsedMedia.filter((media) => media.kind === 'audio');
      const text = preview.text || '';
      const packet = preview.context?.packet;
      const manifest = preview.context?.manifest;
      const hasOutput = Boolean(preview.output && Object.keys(preview.output).length);
      const serialize = (value) => typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      const clampedStill = images.length ? Math.min(stillIdx, images.length - 1) : 0;
      const activeImage = images.length ? images[clampedStill] : null;
      const hasToolbar = Boolean(videos.length || images.length || audios.length || agents?.length || text);
      return h(Modal, {
        contentClassName: 'ait-native-modal-content',
        open: true,
        title: preview.title || t('preview'),
        closeLabel: t('actClose'),
        onClose,
        className: 'ait-native-modal ait-preview-modal',
        footer: h(Button, { variant: 'outline', onClick: onClose }, t('actClose')),
      },
        h('div', { className: 'ait-preview-stage' },
          hasToolbar ? h('div', { className: 'ait-preview-toolbar' },
            h('div', { className: 'ait-preview-chips' },
              videos.length ? h('span', { className: 'ait-preview-chip' }, Icons?.film ? h(Icons.film, { size: 12 }) : null, `${videos.length} ${t('typeVideo')}`) : null,
              images.length ? h('span', { className: 'ait-preview-chip' }, Icons?.image ? h(Icons.image, { size: 12 }) : null, `${images.length} ${t('typeImage')}`) : null,
              agents?.length ? h('span', { className: 'ait-preview-chip' }, Icons?.bot ? h(Icons.bot, { size: 12 }) : null, `${agents.length} ${t('subagent')}`) : null,
              text ? h('span', { className: 'ait-preview-chip' }, `${text.length} ${labelOr('previewChars', 'chars')}`) : null,
            ),
            text ? h(Button, {
              variant: 'outline',
              size: 'sm',
              type: 'button',
              onClick: () => {
                try { globalThis.navigator?.clipboard?.writeText?.(text); } catch {}
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              },
            },
              copied ? (Icons?.check ? h(Icons.check, { size: 13 }) : null) : (Icons?.copy ? h(Icons.copy, { size: 13 }) : null),
              h('span', null, copied ? labelOr('previewCopied', 'Copied') : labelOr('previewCopy', 'Copy text')),
            ) : null,
          ) : null,
          agents ? h('section', { className: 'ait-preview-workers' },
            h('p', { className: 'ait-note' }, t('subagentHint')),
            h('div', { className: 'ait-worker-list', role: 'list' }, agents.map((item) => h(Button, {
              variant: 'ghost', size: 'sm',
              key: item.id, className: 'ait-worker-tab', type: 'button', disabled: !item.sessionId,
              onClick: () => item.sessionId && onOpen?.(item.sessionId),
            },
              h('span', { className: 'ait-worker-icon', 'aria-hidden': true }, Icons?.bot ? h(Icons.bot, { size: 14 }) : null),
              h('span', { className: 'ait-worker-info' },
                h('span', { className: 'ait-worker-name' }, item.title || t('subagent')),
                h('span', { className: 'ait-note' }, item.sessionId ? t('subagentOpen') : t('subagentEmpty')),
              ),
              item.sessionId ? h('span', { className: 'ait-worker-arrow', 'aria-hidden': true }, workerChevron()) : null,
            ))),
          ) : null,
          videos.length || audios.length || activeImage ? h('div', { className: 'ait-preview-gallery' },
            videos.map((media, index) => h('div', { key: media.id || `video-${index}`, className: 'ait-preview-media-wrap is-video' },
              h('video', { className: 'ait-preview-media', src: media.url, controls: true, playsInline: true, autoPlay: index === 0 }),
            )),
            audios.map((media, index) => h('div', { key: media.id || `audio-${index}`, className: 'ait-preview-media-wrap is-audio' },
              h('audio', { className: 'ait-preview-media', src: media.url, controls: true, preload: 'metadata' }),
            )),
            activeImage ? h('div', { key: activeImage.id || `image-${clampedStill}`, className: 'ait-preview-media-wrap is-image' },
              h('img', { className: 'ait-preview-media', alt: '', src: activeImage.url }),
            ) : null,
            images.length > 1 ? h('div', { className: 'ait-preview-thumbs', role: 'tablist' },
              images.map((media, index) => h('button', {
                key: media.id || `thumb-${index}`,
                type: 'button',
                className: `ait-preview-thumb${index === clampedStill ? ' is-active' : ''}`,
                'aria-selected': index === clampedStill,
                onClick: () => setStillIdx(index),
              }, h('img', { alt: '', src: media.url }))),
            ) : null,
          ) : null,
          text ? h('div', { className: 'ait-preview-doc' },
            h('div', { className: 'ait-md' }, markdownView(text)),
          ) : null,
          packet !== undefined ? h('details', { className: 'ait-details', open: true }, h('summary', null, t('compiledContext')), h('pre', { className: 'ait-pre ait-context-packet' }, serialize(packet))) : null,
          manifest !== undefined ? h('details', { className: 'ait-details' }, h('summary', null, t('contextManifest')), h('pre', { className: 'ait-pre ait-context-packet' }, serialize(manifest))) : null,
          hasOutput ? h('details', { className: 'ait-details', open: true }, h('summary', null, t('nodeOutput')), h('pre', { className: 'ait-pre ait-context-packet' }, serialize(preview.output))) : null,
          preview.run?.nodes?.length ? h('ol', { className: 'ait-run' }, preview.run.nodes.map((item) => h('li', { key: item.id }, `${item.action === 'skip' ? t('runSkip') : item.action === 'stale' ? t('runStale') : t('runReady')} ${item.title || t(TYPE_KEYS[item.type] || 'typeRecord')}`))) : null,
          preview.run?.note ? h('p', { className: 'ait-note' }, preview.run.note) : null,
          !videos.length && !audios.length && !images.length && !text && !agents?.length && packet === undefined && !hasOutput ? h('p', { className: 'ait-note' }, t('emptyContent')) : null,
        ),
      );
    }

    function MenuSelect(props) {
      return h(Choice, props);
    }

    function optionList(options) {
      return options.map(([id, label]) => ({ value: id, label }));
    }

    function thinkingSelect(t, value, onChange) {
      return h(MenuSelect, { label: t('thinking'), value: value || '', onChange, options: optionList([['', t('thinkingDefault')], ['low', t('low')], ['medium', t('medium')], ['high', t('high')], ['xhigh', t('xhigh')], ['max', t('max')]]) });
    }

    function enumSelect(value, options, onChange) {
      return h(MenuSelect, { value, onChange, options: optionList(options) });
    }

    function ProjectsDialog({ t, projects, activeId, onClose, onOpen, onRename, onDelete, onCreate }) {
      const [confirmId, setConfirmId] = useState('');
      const [titles, setTitles] = useState({});
      React.useEffect(() => {
        setTitles(Object.fromEntries((projects || []).map((item) => [item.id, item.title || ''])));
      }, [(projects || []).map((item) => `${item.id}:${item.title}`).join('|')]);
      return h(Modal, {
        contentClassName: 'ait-native-modal-content',
        open: true,
        title: t('projectsPage'),
        closeLabel: t('actClose'),
        onClose,
        className: 'ait-native-modal',
        footer: h(React.Fragment, null, h(Button, { variant: 'outline', onClick: onClose }, t('close')), h(Button, { variant: 'primary', onClick: onCreate }, t('newProject'))),
      },
        h('ul', { className: 'ait-project-list' }, (projects || []).map((item) => {
          const isActive = item.id === activeId;
          const confirming = confirmId === item.id;
          return h('li', { key: item.id, className: `ait-project-row${isActive ? ' is-active' : ''}` },
            h('div', { className: 'ait-project-main' },
              h(Input, {
                className: 'ait-native-input',
                value: titles[item.id] ?? item.title ?? '',
                'aria-label': t('name'),
                onChange: (event) => setTitles((prev) => ({ ...prev, [item.id]: event.target.value })),
                onBlur: () => {
                  const next = (titles[item.id] ?? '').trim();
                  if (next && next !== (item.title || '')) onRename(item.id, next);
                },
                onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur(); },
              }),
              isActive ? h('span', { className: 'ait-project-badge' }, t('activeProjectBadge')) : null,
            ),
            h('div', { className: 'ait-project-actions' },
              h(Button, { variant: 'outline', size: 'sm', type: 'button', disabled: isActive, onClick: () => onOpen(item.id) }, t('openProject')),
              h(Button, {
                variant: confirming ? 'outline' : 'ghost',
                size: 'sm',
                className: 'ait-danger',
                type: 'button',
                onClick: () => { if (confirming) onDelete(item.id); else setConfirmId(item.id); },
              }, confirming ? t('confirmDelete') : t('deleteProject')),
            ),
          );
        })),
      );
    }

    function DiscussDialog({ t, hasSelection, onClose, onSend }) {
      const [note, setNote] = useState('');
      const [includeUpstream, setIncludeUpstream] = useState(true);
      const disabled = !hasSelection;
      return h(Modal, {
        contentClassName: 'ait-native-modal-content',
        open: true,
        title: t('discussTitle'),
        closeLabel: t('actClose'),
        onClose,
        className: 'ait-native-modal',
        footer: h(React.Fragment, null,
          h(Button, { variant: 'outline', onClick: onClose }, t('cancel')),
          h(Button, { variant: 'primary', type: 'submit', form: 'ait-discuss-form', disabled }, t('send')),
        ),
      },
        h('form', {
          id: 'ait-discuss-form',
          className: 'ait-form ait-discuss-form',
          onSubmit: (event) => {
            event.preventDefault();
            onSend({ note, includeUpstream });
          },
        },
          h('p', { className: 'ait-note' }, t('discussionGraph')),
          hasSelection ? null : h('p', { className: 'ait-note' }, t('selectNode')),
          h('div', { className: 'ait-discuss-options' },
            h(Checkbox, { label: t('includeUpstream'), checked: includeUpstream, onChange: setIncludeUpstream }),
          ),
          h('label', { className: 'ait-field wide' }, t('note'), h('textarea', { className: 'ait-text', value: note, placeholder: t('note'), 'aria-label': t('note'), onChange: (event) => setNote(event.target.value) })),
        ),
      );
    }

    function BlockingAlertDialog({ t, alert, hasSettings, onOpenSettings, onLocate, onResume, onDismiss }) {
      if (!alert) return null;
      const isFatal = alert.severity === 'fatal' || alert.pausedCanvas === true;
      const tr = (key, fallback) => {
        const value = t(key);
        return !value || value === key ? fallback : value;
      };
      const title = isFatal ? tr('alertFatalTitle', 'Canvas halted automatically') : tr('alertBlockedTitle', 'Node blocked');
      const badge = isFatal ? tr('alertPausedBadge', 'Scheduling halted') : tr('alertBlockedBadge', 'Retries stopped');
      const summary = explain(t, alert.code || alert.message, alert.message && alert.message !== alert.code ? alert.message : '');
      const rawDetail = alert.message && alert.message !== alert.code && alert.message !== summary ? alert.message : '';
      const hint = alert.action === 'settings'
        ? tr('alertHintSettings', 'Update your gateway API key, URL, or model settings, then save to resume.')
        : tr('alertHintInspect', 'Retries are stopped and downstream nodes remain held until the cause is fixed.');
      const showSettings = alert.action === 'settings' && hasSettings && typeof onOpenSettings === 'function';
      const showLocate = Boolean(alert.nodeId) && typeof onLocate === 'function';
      const showResume = Boolean(alert.pausedCanvas || isFatal) && typeof onResume === 'function';
      return h(Modal, {
        contentClassName: 'ait-native-modal-content',
        open: true,
        title,
        closeLabel: t('actClose'),
        onClose: onDismiss,
        className: 'ait-native-modal ait-alert-modal',
        footer: h('div', { className: 'ait-alert-actions' },
          h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: onDismiss }, tr('alertKeepPaused', t('close'))),
          showLocate ? h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: () => onLocate(alert.nodeId) }, tr('alertLocateNode', 'Locate node')) : null,
          showResume ? h(Button, { variant: showSettings ? 'outline' : 'primary', size: 'sm', type: 'button', onClick: onResume }, tr('alertResumeCanvas', t('resume'))) : null,
          showSettings ? h(Button, { variant: 'primary', size: 'sm', type: 'button', onClick: onOpenSettings }, tr('alertOpenSettings', t('settings'))) : null,
        ),
      },
        h('div', { className: 'ait-alert-stage', 'data-alert-code': alert.code || '', 'data-alert-severity': isFatal ? 'fatal' : 'blocked' },
          h('div', { className: `ait-alert-hero${isFatal ? '' : ' is-blocked'}` },
            h('span', { className: 'ait-alert-icon', 'aria-hidden': true }, Icons?.alertTriangle ? h(Icons.alertTriangle, { size: 18 }) : '!'),
            h('div', { className: 'ait-alert-headline' },
              h('span', { className: 'ait-alert-badge' }, badge),
              h('p', { className: 'ait-alert-summary' }, summary || alert.code || title),
            ),
          ),
          h('div', { className: 'ait-alert-meta' },
            h('div', { className: 'ait-alert-kv' },
              h('span', { className: 'ait-alert-k' }, tr('alertNodeLabel', 'Affected node')),
              h('span', { className: 'ait-alert-v' }, alert.nodeTitle || alert.nodeId || '-'),
            ),
            h('div', { className: 'ait-alert-kv' },
              h('span', { className: 'ait-alert-k' }, tr('alertCodeLabel', 'Error code')),
              h('span', { className: 'ait-alert-v' }, h('code', null, alert.code || 'error')),
            ),
          ),
          rawDetail ? h('pre', { className: 'ait-alert-detail' }, rawDetail) : null,
          h('p', { className: 'ait-alert-hint' }, hint),
        ),
      );
    }

    return {
      Overview,
      NodeCard,
      ContextEditor,
      DataField,
      Inspector,
      inspectorFields,
      EdgeInspector,
      PreviewDialog,
      BlockingAlertDialog,
      MenuSelect,
      optionList,
      thinkingSelect,
      enumSelect,
      ProjectsDialog,
      DiscussDialog,
      registerNodeRenderer,
      mindmap,
      cardMedia,
      cardImage,
      collectDeclaredMedia,
      collectDeclaredImages,
      conversationCard,
      declaredCard,
    };
  },
});
