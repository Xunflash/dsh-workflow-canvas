window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.page.js',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const { useEffect, useLayoutEffect, useRef, useState } = React;
    const { assets, canvas, widgets, ui, workflow } = globalThis.__aiTheaterParts;
    const { Button, Modal } = ui;
    const { RunDialog, statusLabel } = workflow;
    const { Icons, TYPE_KEYS, ADD_TYPES, NODE_WIDTH, NODE_HEIGHT } = assets;
    const { createId, explain, canvasBinding, createSessionClient, typeLabel, blankNode, defaultEdgeRole, wouldCreateCycle, nodeSize, placeAt, layoutNodes, layoutFolderMembers, estimateMediaProgress, declaredGenerating, generatingUpstreamMap, visibleNodes, wideVideoCard, portPoint, curve, routeGraphEdges, adoptRemoteGraph, iosEase, interpolateCameraView, cameraDurationMs, computeActiveFocus, selectFocusViewport, viewportNeedsMove, selectFocusRenderSets, PanelIcon } = canvas;
    const { Overview, NodeCard, Inspector, EdgeInspector, PreviewDialog, BlockingAlertDialog, ProjectsDialog, DiscussDialog, collectDeclaredMedia } = widgets;
    const UI_GUARD = '.ait-dock, [role="dialog"], [role="menu"], .ait-popover, .ait-map, .ait-map-tools, .ait-empty-card, .ait-toast, .ait-focus-pill, .ait-selection-pill, .ait-fullscreen, .ait-node-quickbar, .ait-search-mask, .ait-search-panel';
    const EDGE_ROLE_KEYS = new Map([
      ['target', 'roleTarget'],
      ['skill', 'roleSkill'],
      ['source', 'roleSource'],
      ['feedback', 'roleFeedback'],
    ]);
    const WIRE_MODES = ['smoothstep', 'bezier'];
    const WIRE_MODE_STORAGE_KEY = 'ait.wireMode';
    const FOCUS_AGENT_STORAGE_KEY = 'ait.focusAgentMode';
    let savedWireMode = 'smoothstep';
    let savedFocusAgentMode = true;
    const MENU_GROUP_ORDER = [
      { id: 'content', key: 'menuGroupContent', fallback: 'Core Nodes' },
      { id: 'collab', key: 'menuGroupCollab', fallback: 'Agents & Skills' },
      { id: 'custom', key: 'menuGroupCustom', fallback: 'Pack & Custom Types' },
    ];
    const MENU_TYPE_META = {
      record: { group: 'content', icon: 'fileText', cat: 'text', descKey: 'menuDescRecord' },
      agent: { group: 'collab', icon: 'bot', cat: 'agent', descKey: 'menuDescAgent' },
      team: { group: 'collab', icon: 'users', cat: 'team', descKey: 'menuDescTeam' },
      skill: { group: 'collab', icon: 'wand', cat: 'skill', descKey: 'menuDescSkill' },
      folder: { group: 'collab', icon: 'folder', cat: 'config', descKey: 'menuDescFolder' },
    };

    function readWireMode() {
      try {
        const stored = globalThis.localStorage?.getItem?.(WIRE_MODE_STORAGE_KEY);
        if (stored === 'bezier' || stored === 'quiet') {
          savedWireMode = 'bezier';
          return 'bezier';
        }
        if (stored === 'smoothstep' || stored === 'smart' || stored === 'bus') {
          savedWireMode = 'smoothstep';
          return 'smoothstep';
        }
      } catch {}
      return savedWireMode;
    }

    function writeWireMode(mode) {
      const next = mode === 'bezier' ? 'bezier' : 'smoothstep';
      savedWireMode = next;
      try { globalThis.localStorage?.setItem?.(WIRE_MODE_STORAGE_KEY, next); } catch {}
    }

    function readFocusAgentMode() {
      try {
        const stored = globalThis.localStorage?.getItem?.(FOCUS_AGENT_STORAGE_KEY);
        if (stored === '0' || stored === 'false') {
          savedFocusAgentMode = false;
          return false;
        }
        if (stored === '1' || stored === 'true') {
          savedFocusAgentMode = true;
          return true;
        }
      } catch {}
      return savedFocusAgentMode;
    }

    function writeFocusAgentMode(enabled) {
      const next = enabled !== false;
      savedFocusAgentMode = next;
      try { globalThis.localStorage?.setItem?.(FOCUS_AGENT_STORAGE_KEY, next ? '1' : '0'); } catch {}
    }

    function prefersReducedMotion() {
      try {
        return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
      } catch {
        return false;
      }
    }

    function renderIcon(name, size = 14) {
      const Icon = Icons?.[name];
      return typeof Icon === 'function' ? h(Icon, { size }) : null;
    }

    function tr(t, key, fallback) {
      const value = t(key);
      return !value || value === key ? (fallback !== undefined ? fallback : key) : value;
    }

    function pauseFlags(result) {
      const returnedProject = result?.project && typeof result.project === 'object' ? result.project : null;
      const projectFlag = typeof result?.projectPaused === 'boolean'
        ? result.projectPaused
        : (returnedProject && typeof returnedProject.paused === 'boolean' ? returnedProject.paused : undefined);
      const canvasFlag = typeof result?.canvasPaused === 'boolean' ? result.canvasPaused : undefined;
      const legacyFlag = typeof result?.paused === 'boolean' ? result.paused : undefined;
      return {
        returnedProject,
        nextProjectPaused: typeof projectFlag === 'boolean' ? projectFlag : legacyFlag,
        nextSettingsPaused: typeof canvasFlag === 'boolean' ? canvasFlag : (typeof legacyFlag === 'boolean' ? legacyFlag : projectFlag),
      };
    }

    function gridTransform(view) {
      const zoom = view?.zoom > 0 ? view.zoom : 1;
      let screenStep = 24 * zoom;
      while (screenStep < 24) screenStep *= 2;
      while (screenStep >= 48) screenStep /= 2;
      const scale = screenStep / 24;
      const vx = Number.isFinite(view?.x) ? view.x : 0;
      const vy = Number.isFinite(view?.y) ? view.y : 0;
      const ox = (((vx % screenStep) + screenStep) % screenStep) - screenStep;
      const oy = (((vy % screenStep) + screenStep) % screenStep) - screenStep;
      return `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    }

    function approxTextWidth(label) {
      let units = 0;
      for (const ch of String(label || '')) units += ch.charCodeAt(0) > 255 ? 11.5 : 6.6;
      return Math.max(40, Math.ceil(units + 16));
    }

    function arrowMarker(id, fill) {
      return h('marker', {
        id,
        viewBox: '0 0 10 7',
        refX: 9.2,
        refY: 3.5,
        markerWidth: 10,
        markerHeight: 7,
        orient: 'auto',
        markerUnits: 'userSpaceOnUse',
      }, h('path', { d: 'M 0.8 0.8 L 8.4 3.5 L 0.8 6.2 Z', fill, pointerEvents: 'none' }));
    }

    function validHex(value) {
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : '';
    }

    function depsEqual(prev, next) {
      if (!prev || !next || prev.length !== next.length) return false;
      for (let i = 0; i < prev.length; i += 1) {
        if (!Object.is(prev[i], next[i])) return false;
      }
      return true;
    }

    function useMemoized(factory, deps) {
      const ref = useRef(null);
      if (!ref.current || !depsEqual(ref.current.deps, deps)) {
        ref.current = { deps, value: factory() };
      }
      return ref.current.value;
    }

    function lodForZoom(zoom) {
      const z = zoom || 1;
      return z < 0.30 ? 'overview' : z < 0.48 ? 'compact' : 'detail';
    }

    function hasRaf() {
      return typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';
    }

    function activitySignature(nodes) {
      return (Array.isArray(nodes) ? nodes : [])
        .map((item) => `${item?.id || ''}|${item?.sessionId || ''}|${item?.streaming ? 1 : 0}|${item?.text || ''}`)
        .join('\0');
    }

    function wireDashArray(edge, edgeDef, isFlowing) {
      if (edgeDef?.pattern === 'solid') return undefined;
      if (edgeDef?.pattern === 'dotted') return '2 5';
      if (edgeDef?.pattern === 'dashed') return '6 4';
      if (edge.role === 'skill') return '2 5';
      if (edge.role === 'feedback') return '5 4';
      if (edge.role === 'target' && !isFlowing) return '6 4';
      return undefined;
    }

    function displayProjectTitle(t, title) {
      const value = String(title || '').trim();
      if (!value || value === '未命名剧场') return t('untitled');
      return value;
    }

    function countUnit(t, count, singularKey, pluralKey, singularFallback, pluralFallback) {
      return count === 1 ? tr(t, singularKey, singularFallback) : tr(t, pluralKey, pluralFallback);
    }

    function workflowSlug(title) {
      const clean = String(title || 'workflow').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-').replace(/^-+|-+$/g, '');
      return clean || 'workflow';
    }

    function downloadTextFile(filename, text, mime = 'text/plain;charset=utf-8') {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    }

    function TheaterPage(props) {
      const sessions = props.useSessions((snapshot) => snapshot);
      const binding = canvasBinding(sessions, props.sessionId);
      if (!binding.sessionId || props.embedded && !props.sessionId) {
        return h('div', { className: 'ait-root' },
          h('div', { className: 'ait-state-card' },
            h('div', { className: 'ait-state-icon', 'aria-hidden': true }, h(PanelIcon, { size: 22 })),
            h('p', { className: 'ait-state-title' }, props.t('noSession')),
          ),
        );
      }
      const list = Array.isArray(sessions?.sessions) ? sessions.sessions : Array.isArray(sessions?.list) ? sessions.list : [];
      const boundSession = list.find((item) => item?.id === binding.sessionId) || sessions?.byId?.[binding.sessionId] || null;
      const sessionRunning = Boolean(boundSession?.running || boundSession?.busy || boundSession?.streaming || boundSession?.status === 'running' || sessions?.runningSessionIds?.includes?.(binding.sessionId));
      return h(CanvasPage, { ...props, key: binding.key, sessionId: binding.sessionId, sessionRunning });
    }

    function CanvasPage(props) {
      const t = props.t;
      const clientRef = useRef(null);
      const rpc = (...args) => clientRef.current.rpc(...args);
      const uploadMedia = (...args) => clientRef.current.uploadMedia(...args);
      const saveTimerRef = useRef(null);
      const loadTimerRef = useRef(null);
      const loadAttemptsRef = useRef(0);
      const viewFrameRef = useRef(0);
      const viewSettleTimerRef = useRef(null);
      const dragFrameRef = useRef(0);
      const cameraAnimRef = useRef(0);
      const cameraFallbackTimerRef = useRef(0);
      const focusTimerRef = useRef(null);
      const focusFadeTimerRef = useRef(null);
      const focusReleaseTimerRef = useRef(null);
      useEffect(() => {
        const client = createSessionClient(props.sessionId);
        clientRef.current = client;
        return () => {
          clearTimeout(saveTimerRef.current);
          clearTimeout(loadTimerRef.current);
          clearTimeout(viewSettleTimerRef.current);
          clearTimeout(focusTimerRef.current);
          clearTimeout(focusFadeTimerRef.current);
          clearTimeout(focusReleaseTimerRef.current);
          if (viewFrameRef.current && hasRaf()) cancelAnimationFrame(viewFrameRef.current);
          if (dragFrameRef.current && hasRaf()) cancelAnimationFrame(dragFrameRef.current);
          clearTimeout(cameraFallbackTimerRef.current);
          if (cameraAnimRef.current && hasRaf()) cancelAnimationFrame(cameraAnimRef.current);
          client.dispose();
        };
      }, []);
      const [boot, setBoot] = useState('loading');
      const [bootError, setBootError] = useState('');
      const [meta, setMeta] = useState(null);
      const [project, setProject] = useState(null);
      const [activity, setActivity] = useState({});
      const [models, setModels] = useState([]);
      const [defaultModel, setDefaultModel] = useState(null);
      const [selectedId, setSelectedId] = useState('');
      const [picked, setPicked] = useState([]);
      const [marquee, setMarquee] = useState(null);
      const [openId, setOpenId] = useState('');
      const [hoverId, setHoverId] = useState('');
      const [hoverEdgeId, setHoverEdgeId] = useState('');
      const [selectedEdge, setSelectedEdge] = useState('');
      const [wireMode, setWireMode] = useState(() => readWireMode());
      const [focusAgentMode, setFocusAgentMode] = useState(() => readFocusAgentMode());
      const [focusSuspended, setFocusSuspended] = useState(false);
      const [focusTransition, setFocusTransition] = useState({ nodes: [], edges: [] });
      const [searchOpen, setSearchOpen] = useState(false);
      const [searchQuery, setSearchQuery] = useState('');
      const [searchIndex, setSearchIndex] = useState(0);
      const searchInputRef = useRef(null);
      const [menu, setMenu] = useState(null);
      const [menuQuery, setMenuQuery] = useState('');
      const [menuIndex, setMenuIndex] = useState(0);
      const menuInputRef = useRef(null);
      useEffect(() => {
        if (!menu) return undefined;
        setMenuQuery('');
        setMenuIndex(0);
        if (menu.kind !== 'project') requestAnimationFrame(() => menuInputRef.current?.focus());
        const close = (event) => {
          if (event.button !== 0 || event.target.closest?.('[role="menu"], .ait-popover')) return;
          setMenu(null);
        };
        const onKey = (event) => {
          if (event.key === 'Escape') setMenu(null);
        };
        window.addEventListener('pointerdown', close);
        window.addEventListener('keydown', onKey);
        return () => {
          window.removeEventListener('pointerdown', close);
          window.removeEventListener('keydown', onKey);
        };
      }, [menu]);
      const [projectsOpen, setProjectsOpen] = useState(false);
      const [discussOpen, setDiscussOpen] = useState(false);
      const [preview, setPreview] = useState(null);
      const [runOpen, setRunOpen] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [dismissedAlertId, setDismissedAlertId] = useState('');
      const [uploading, setUploading] = useState(false);
      const materialInputRef = useRef(null);
      const workflowInputRef = useRef(null);
      const uploadRef = useRef(null);
      useEffect(() => () => uploadRef.current?.abort(), []);
      const [notice, setNotice] = useState('');
      const [linking, setLinking] = useState(null);
      const [viewTick, setViewTick] = useState(0);
      const [sizeVersion, setSizeVersion] = useState(0);
      const [now, setNow] = useState(() => Date.now());
      const [focused, setFocused] = useState(false);
      const canvasRef = useRef(null);
      const worldRef = useRef(null);
      const gridLayerRef = useRef(null);
      const zoomReadoutRef = useRef(null);
      const overviewSyncRef = useRef(null);
      const canvasRectRef = useRef(null);
      const zoomTextRef = useRef('');
      const zoomTextAtRef = useRef(0);
      const viewRef = useRef({ x: 48, y: 48, zoom: 1 });
      const lastSyncedViewRef = useRef({ lod: 'detail', x: 48, y: 48, zoom: 1 });
      const interactingRef = useRef(false);
      const measuredSizesRef = useRef(new Map());
      const hostSizeRef = useRef(null);
      const activitySigRef = useRef('');
      const projectRef = useRef(null);
      const dirtyRef = useRef(false);
      const epochRef = useRef(0);
      const revisionRef = useRef(0);
      const seenRef = useRef({ nodes: [], edges: [] });
      const spaceRef = useRef(false);
      const linkCancelRef = useRef(false);
      const historyRef = useRef([]);
      const redoRef = useRef([]);
      const historyLockRef = useRef(0);
      const selectedRef = useRef('');
      const pickedRef = useRef([]);
      const prevFocusRef = useRef({ signature: '', nodeIds: [], edgeIds: [] });
      const hadActiveFocusRef = useRef(false);
      const focusStateRef = useRef({ mode: true, suspended: false, hasActiveFocus: false, active: false });
      selectedRef.current = selectedId;
      pickedRef.current = picked;

      function noteSeen(projectValue) {
        if (!projectValue) return;
        seenRef.current = {
          nodes: (projectValue.nodes || []).map((node) => node.id),
          edges: (projectValue.edges || []).map((edge) => edge.id),
        };
      }

      function applyCanvasState(state) {
        if (!state?.project) return;
        cancelCameraAnimation();
        clearTimeout(focusTimerRef.current);
        clearTimeout(focusFadeTimerRef.current);
        clearTimeout(focusReleaseTimerRef.current);
        prevFocusRef.current = { signature: '', nodeIds: [], edgeIds: [] };
        hadActiveFocusRef.current = false;
        setFocusSuspended(false);
        setFocusTransition({ nodes: [], edges: [] });
        noteSeen(state.project);
        revisionRef.current = state.revision || revisionRef.current;
        viewRef.current = state.project.viewport || viewRef.current;
        projectRef.current = state.project;
        setProject(state.project);
        setMeta(state);
        setActivity(state.activity || state.project.activity || {});
        historyRef.current = [];
        redoRef.current = [];
        setSelectedId('');
        setPicked([]);
        setOpenId('');
        setSelectedEdge('');
        setRunOpen(false);
        setSearchOpen(false);
        requestAnimationFrame(() => focusLead(state.project));
      }

      function focusLead(projectValue) {
        const view = projectValue?.viewport;
        const lead = projectValue?.nodes?.find((node) => node.type === 'lead');
        const fresh = !view || (view.x === 48 && view.y === 48 && view.zoom === 1);
        if (fresh && visibleNodes(projectValue?.nodes || []).length > 1 && visibleCanvas()) {
          const currentView = viewRef.current;
          const stillFresh = !currentView || (currentView.x === 48 && currentView.y === 48 && currentView.zoom === 1);
          if (stillFresh && !hadActiveFocusRef.current) fit({ preserveFocus: true, persist: false });
          return;
        }
        if (!fresh || !lead) {
          applyView(viewRef.current);
          return;
        }
        const rect = visibleCanvas();
        if (!rect) {
          applyView(viewRef.current);
          return;
        }
        viewRef.current = {
          zoom: 1,
          x: rect.width / 2 - (lead.x + NODE_WIDTH / 2),
          y: rect.height / 2 - (lead.y + NODE_HEIGHT / 2),
        };
        applyView(viewRef.current);
      }

      function setInteracting(active) {
        if (interactingRef.current === active) return;
        interactingRef.current = active;
        canvasRef.current?.classList?.toggle?.('is-interacting', active);
      }

      function applyViewDom(view, forceReadout = false) {
        if (worldRef.current) worldRef.current.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`;
        if (gridLayerRef.current) {
          gridLayerRef.current.style.transform = gridTransform(view);
        }
        if (zoomReadoutRef.current) {
          const nextPct = `${Math.round((view.zoom || 1) * 100)}%`;
          const nowMs = Date.now();
          if (zoomTextRef.current !== nextPct && (forceReadout || !interactingRef.current || nowMs - zoomTextAtRef.current >= 120)) {
            zoomTextRef.current = nextPct;
            zoomTextAtRef.current = nowMs;
            zoomReadoutRef.current.textContent = nextPct;
          }
        }
        overviewSyncRef.current?.(view, hostSizeRef.current);
      }

      function syncViewState(view) {
        const zoom = view.zoom || 1;
        lastSyncedViewRef.current = { lod: lodForZoom(zoom), x: view.x, y: view.y, zoom };
        setViewTick((value) => value + 1);
      }

      function applyView(view, options) {
        const immediate = options?.immediate !== false;
        applyViewDom(view, immediate);
        if (!immediate) return;
        syncViewState(view);
      }

      function scheduleInteractiveView() {
        if (!hasRaf()) {
          applyView(viewRef.current, { immediate: false });
          return;
        }
        if (!viewFrameRef.current) {
          viewFrameRef.current = requestAnimationFrame(() => {
            viewFrameRef.current = 0;
            applyView(viewRef.current, { immediate: false });
          });
        }
      }

      function cancelCameraAnimation() {
        clearTimeout(cameraFallbackTimerRef.current);
        cameraFallbackTimerRef.current = 0;
        if (cameraAnimRef.current && hasRaf()) {
          cancelAnimationFrame(cameraAnimRef.current);
          cameraAnimRef.current = 0;
        }
        canvasRef.current?.classList?.remove?.('is-camera-gliding');
      }

      function suspendFocusOnUserCamera() {
        cancelCameraAnimation();
        clearTimeout(focusTimerRef.current);
        clearTimeout(focusReleaseTimerRef.current);
        if (focusStateRef.current.mode && !focusStateRef.current.suspended && focusStateRef.current.hasActiveFocus) {
          clearTimeout(focusFadeTimerRef.current);
          setFocusSuspended(true);
          setFocusTransition({ nodes: [], edges: [] });
        }
      }

      function animateViewTo(targetView, options = {}) {
        cancelCameraAnimation();
        if (!targetView) return;
        const hiddenTab = typeof document !== 'undefined' && document.hidden === true;
        if (options.instant || hiddenTab || prefersReducedMotion() || !hasRaf()) {
          viewRef.current = targetView;
          applyView(targetView, { immediate: true });
          options.onDone?.();
          return;
        }
        const startView = { ...viewRef.current };
        const rect = visibleCanvas() || canvasRef.current?.getBoundingClientRect?.() || { width: 1280, height: 720 };
        const duration = options.durationMs || cameraDurationMs(startView, targetView, rect);
        const startedAt = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
        let rafStarted = false;
        canvasRef.current?.classList?.add?.('is-camera-gliding');
        const step = (ts) => {
          if (!rafStarted) {
            rafStarted = true;
            clearTimeout(cameraFallbackTimerRef.current);
            cameraFallbackTimerRef.current = 0;
          }
          const nowTs = typeof ts === 'number' ? ts : Date.now();
          const raw = Math.min(1, Math.max(0, (nowTs - startedAt) / duration));
          const eased = iosEase(raw);
          const next = interpolateCameraView(startView, targetView, eased, rect);
          viewRef.current = next;
          applyViewDom(next);
          if (raw >= 1) {
            cameraAnimRef.current = 0;
            canvasRef.current?.classList?.remove?.('is-camera-gliding');
            syncViewState(next);
            options.onDone?.();
            return;
          }
          cameraAnimRef.current = requestAnimationFrame(step);
        };
        cameraAnimRef.current = requestAnimationFrame(step);
        cameraFallbackTimerRef.current = setTimeout(() => {
          cameraFallbackTimerRef.current = 0;
          if (rafStarted) return;
          cancelCameraAnimation();
          viewRef.current = targetView;
          applyView(targetView, { immediate: true });
          options.onDone?.();
        }, 140);
      }

      function toggleFocusAgentMode() {
        if (focusStateRef.current.mode && focusStateRef.current.suspended) {
          setFocusSuspended(false);
          setViewTick((tick) => tick + 1);
          return;
        }
        const next = !focusStateRef.current.mode;
        writeFocusAgentMode(next);
        clearTimeout(focusTimerRef.current);
        clearTimeout(focusFadeTimerRef.current);
        clearTimeout(focusReleaseTimerRef.current);
        cancelCameraAnimation();
        setFocusAgentMode(next);
        setFocusSuspended(false);
        setFocusTransition({ nodes: [], edges: [] });
        setViewTick((tick) => tick + 1);
        if (!next) {
          prevFocusRef.current = { signature: '', nodeIds: [], edgeIds: [] };
          hadActiveFocusRef.current = false;
        }
      }

      function show(text) {
        setNotice(text);
      }

      async function load() {
        clearTimeout(loadTimerRef.current);
        setBoot('loading');
        try {
          const state = await rpc('state');
          if (state.ok === false) throw new Error(explain(t, state.error, state.detail));
          noteSeen(state.project);
          revisionRef.current = state.revision || 0;
          viewRef.current = state.project?.viewport || { x: 48, y: 48, zoom: 1 };
          projectRef.current = state.project;
          setMeta(state);
          setProject(state.project);
          setActivity(state.activity || state.project?.activity || {});
          setBoot('ready');
          loadAttemptsRef.current = 0;
          requestAnimationFrame(() => focusLead(state.project));
          rpc('models').then((listed) => {
            if (listed?.ok !== false) {
              setModels(listed.models || []);
              setDefaultModel(listed.defaultModel || null);
            }
          }).catch(() => {});
        } catch (error) {
          if (error.name === 'AbortError') return;
          if (error.message === 'session-workspace-unavailable' && ++loadAttemptsRef.current < 20) {
            loadTimerRef.current = setTimeout(load, 250);
            return;
          }
          setBootError(explain(t, error.message, error.detail) || String(error.message || error));
          setBoot('error');
        }
      }

      useEffect(() => { load(); }, []);

      useLayoutEffect(() => {
        if (boot === 'ready' && projectRef.current) focusLead(projectRef.current);
      }, [boot, project?.id]);

      useLayoutEffect(() => {
        if (boot !== 'ready') return;
        const rect = canvasRef.current?.getBoundingClientRect?.();
        if (rect && rect.width > 0 && rect.height > 0) {
          hostSizeRef.current = { width: rect.width, height: rect.height };
          canvasRectRef.current = rect;
        }
        const els = worldRef.current?.querySelectorAll?.('article[data-node]');
        if (!els) return;
        const cache = measuredSizesRef.current;
        const alive = new Set();
        let changed = false;
        for (const el of els) {
          const id = el.dataset?.node;
          if (!id || !el.offsetWidth || !el.offsetHeight) continue;
          alive.add(id);
          const prev = cache.get(id);
          if (!prev || Math.abs(prev.width - el.offsetWidth) >= 2 || Math.abs(prev.height - el.offsetHeight) >= 2) {
            cache.set(id, { width: el.offsetWidth, height: el.offsetHeight });
            changed = true;
          }
        }
        if (cache.size > alive.size && !focusStateRef.current.active && (projectRef.current?.nodes?.length || 0) <= 24) {
          for (const key of cache.keys()) {
            if (!alive.has(key)) cache.delete(key);
          }
        }
        if (changed) setSizeVersion((value) => value + 1);
      }, [boot, project?.id, project?.nodes, sizeVersion]);

      useEffect(() => {
        const node = canvasRef.current;
        if (!node || typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver((entries) => {
          const box = entries[0]?.contentRect;
          if (!box || box.width <= 0 || box.height <= 0) return;
          canvasRectRef.current = null;
          const prev = hostSizeRef.current;
          if (!prev || Math.abs(prev.width - box.width) >= 2 || Math.abs(prev.height - box.height) >= 2) {
            hostSizeRef.current = { width: box.width, height: box.height };
            setViewTick((value) => value + 1);
          }
        });
        const onResize = () => { canvasRectRef.current = null; };
        observer.observe(node);
        window.addEventListener('resize', onResize);
        return () => {
          observer.disconnect();
          window.removeEventListener('resize', onResize);
        };
      }, [boot]);

      useEffect(() => () => {
        document.documentElement.classList.remove('ait-theater-focus');
        document.querySelector('.ait-focus-frame')?.classList.remove('ait-focus-frame');
        document.querySelector('.ait-focus-sidebar')?.classList.remove('ait-focus-sidebar');
      }, []);

      useEffect(() => {
        if (searchOpen) {
          setSearchIndex(0);
          requestAnimationFrame(() => searchInputRef.current?.focus());
        } else {
          setSearchQuery('');
        }
      }, [searchOpen]);

      useEffect(() => {
        const node = canvasRef.current;
        if (!node) return undefined;
        const onWheel = (event) => {
          if (event.target.closest?.(`${UI_GUARD}, .ait-node-b`)) return;
          event.preventDefault();
          suspendFocusOnUserCamera();
          if (!interactingRef.current || !canvasRectRef.current) {
            const fresh = node.getBoundingClientRect();
            canvasRectRef.current = fresh;
            if (fresh.width > 0 && fresh.height > 0) hostSizeRef.current = { width: fresh.width, height: fresh.height };
          }
          const rect = canvasRectRef.current;
          const view = viewRef.current;
          const zoom = Math.min(2.5, Math.max(0.02, view.zoom * Math.exp(-event.deltaY * 0.0015)));
          const wx = (event.clientX - rect.left - view.x) / view.zoom;
          const wy = (event.clientY - rect.top - view.y) / view.zoom;
          viewRef.current = { zoom, x: event.clientX - rect.left - wx * zoom, y: event.clientY - rect.top - wy * zoom };
          setInteracting(true);
          scheduleInteractiveView();
          clearTimeout(viewSettleTimerRef.current);
          viewSettleTimerRef.current = setTimeout(() => {
            setInteracting(false);
            applyView(viewRef.current, { immediate: true });
            markDirty();
          }, 140);
        };
        node.addEventListener('wheel', onWheel, { passive: false });
        return () => node.removeEventListener('wheel', onWheel);
      }, [boot]);

      useEffect(() => {
        let polling = false;
        let stopped = false;
        const timer = setInterval(async () => {
          if (polling || !projectRef.current) return;
          polling = true;
          const currentId = projectRef.current.id;
          try {
            const rev = await rpc('revision');
            if (stopped || projectRef.current?.id !== currentId) return;
            if (rev.revision && (rev.revision !== revisionRef.current || rev.activeProjectId !== currentId)) {
              let state = await rpc('state');
              if (stopped || projectRef.current?.id !== currentId || !state.project) return;
              if (state.project.id !== currentId) {
                if (dirtyRef.current) {
                  clearTimeout(saveTimerRef.current);
                  await flushSave(epochRef.current);
                  if (stopped || dirtyRef.current || projectRef.current?.id !== currentId) return;
                  state = await rpc('state');
                }
                if (!stopped && projectRef.current?.id === currentId && !dirtyRef.current) applyCanvasState(state);
                return;
              }
              revisionRef.current = state.revision || revisionRef.current;
              const next = dirtyRef.current ? adoptRemoteGraph(projectRef.current, state.project) : { ...state.project, viewport: viewRef.current };
              projectRef.current = next;
              setProject(next);
              noteSeen(next);
              setMeta(state);
            }
          } catch {} finally { polling = false; }
        }, 4000);
        return () => { stopped = true; clearInterval(timer); };
      }, []);

      useEffect(() => {
        const running = (project?.nodes || []).some((node) => declaredGenerating(node, meta?.nodeTypes));
        if (!running) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [project?.nodes?.map((node) => `${node.id}:${node.status}`).join('|'), meta?.nodeTypes]);

      useEffect(() => {
        if (!project) return undefined;
        const streamingIds = (project.nodes || [])
          .filter((node) => node.status === 'generating')
          .map((node) => node.id).slice(0, 48);
        if (!streamingIds.length) {
          if (activitySigRef.current) {
            activitySigRef.current = '';
            setActivity({});
          }
          return undefined;
        }
        let stop = false;
        let timer = null;
        async function pollActivity() {
          if (stop) return;
          try {
            const result = await rpc('activity', { projectId: project.id, nodeIds: streamingIds });
            if (stop) return;
            if (result?.ok && Array.isArray(result.nodes)) {
              const sig = activitySignature(result.nodes);
              if (sig !== activitySigRef.current) {
                activitySigRef.current = sig;
                setActivity(Object.fromEntries(result.nodes.map((node) => [node.id, node])));
              }
            }
          } catch {}
          if (!stop) timer = setTimeout(pollActivity, 1800);
        }
        pollActivity();
        return () => { stop = true; clearTimeout(timer); };
      }, [project?.id, project?.nodes?.map((node) => `${node.id}:${node.status}`).join('|'), meta?.nodeTypes]);

      useEffect(() => {
        const down = (event) => {
          if (event.target.closest?.('[role="dialog"], [role="menu"], .ait-popover')) return;
          const mod = event.ctrlKey || event.metaKey;
          const lower = event.key.toLowerCase();
          if (mod && !event.altKey && lower === 'k') {
            event.preventDefault();
            setSearchOpen((open) => !open);
            return;
          }
          if (event.key === 'Escape') {
            setMenu(null);
            setDiscussOpen(false);
            setPreview(null);
            setSettingsOpen(false);
            setLinking(null);
            setSearchOpen(false);
            return;
          }
          if (event.code === 'Space') spaceRef.current = true;
          const typing = event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.tagName === 'SELECT');
          if (typing) return;
          if (mod && !event.altKey && lower === 'z' && !event.shiftKey) {
            event.preventDefault();
            undoProject();
            return;
          }
          if (mod && !event.altKey && ((lower === 'z' && event.shiftKey) || lower === 'y')) {
            event.preventDefault();
            redoProject();
            return;
          }
          if (mod && !event.altKey && event.key === '0') {
            event.preventDefault();
            resetZoom();
            return;
          }
          if (!mod && !event.altKey && lower === 'f') {
            event.preventDefault();
            fit();
            return;
          }
          if (!mod && !event.altKey && lower === 'g') {
            event.preventDefault();
            toggleFocusAgentMode();
            return;
          }
          if (!mod && !event.altKey && lower === 'l' && projectRef.current && !projectRef.current.execution?.graphLocked) {
            event.preventDefault();
            arrange();
            return;
          }
          if ((event.key === 'Delete' || event.key === 'Backspace') && projectRef.current) {
            event.preventDefault();
            if (selectedEdge) updateProject((current) => ({ ...current, edges: current.edges.filter((edge) => edge.id !== selectedEdge) }));
            else if (pickedRef.current.length > 1) {
              const doomed = new Set(pickedRef.current);
              updateProject((current) => ({
                ...current,
                nodes: current.nodes.filter((node) => !doomed.has(node.id)),
                edges: current.edges.filter((edge) => !doomed.has(edge.from) && !doomed.has(edge.to)),
              }));
              setPicked([]);
              setSelectedId('');
              setOpenId('');
            } else if (selectedId) {
              updateProject((current) => ({
                ...current,
                nodes: current.nodes.filter((node) => node.id !== selectedId),
                edges: current.edges.filter((edge) => edge.from !== selectedId && edge.to !== selectedId),
              }));
              setSelectedId('');
              setOpenId('');
              setPicked([]);
            }
            setSelectedEdge('');
          }
        };
        const up = (event) => { if (event.code === 'Space') spaceRef.current = false; };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
      }, [selectedId, selectedEdge]);

      function markDirty() {
        epochRef.current += 1;
        dirtyRef.current = true;
        const ticket = epochRef.current;
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => flushSave(ticket), 450);
      }

      async function flushSave(ticket) {
        const current = projectRef.current;
        if (!current) return;
        const payload = { ...current, viewport: viewRef.current };
        const seen = seenRef.current;
        try {
          const result = await rpc('saveProject', { project: payload, seenNodeIds: seen.nodes, seenEdgeIds: seen.edges });
          if (result.ok === false) throw new Error(explain(t, result.error, result.detail));
          if (result.revision) revisionRef.current = result.revision;
          if (result.project && projectRef.current?.id === result.project.id) {
            const next = { ...adoptRemoteGraph(projectRef.current, result.project), viewport: viewRef.current };
            const remoteNodes = new Map(result.project.nodes.map((node) => [node.id, node]));
            const submittedNodes = new Map(payload.nodes.map((node) => [node.id, node]));
            next.nodes = next.nodes.map((node) => {
              const sent = submittedNodes.get(node.id);
              const remote = remoteNodes.get(node.id);
              return remote && sent && sent.x === node.x && sent.y === node.y ? { ...node, x: remote.x, y: remote.y } : node;
            });
            projectRef.current = next;
            setProject(next);
            noteSeen(next);
          }
          if (ticket === epochRef.current) dirtyRef.current = false;
        } catch (error) {
          show(explain(t, error.message, error.detail) || String(error.message || error));
        }
      }

      function snapshotProject(value) {
        return JSON.parse(JSON.stringify({ nodes: value.nodes, edges: value.edges }));
      }

      function rememberProject(value) {
        if (historyLockRef.current > 0) return;
        const history = historyRef.current;
        const last = history.at(-1);
        if (!last || last.nodes !== value.nodes || last.edges !== value.edges) history.push(snapshotProject(value));
        if (history.length > 80) history.shift();
        redoRef.current = [];
      }

      function updateProject(mutator, options) {
        const prev = projectRef.current;
        if (!prev) return;
        const next = mutator(prev);
        if (prev.execution?.graphLocked && options?.positionsOnly !== true) {
          const original = new Map(prev.nodes.map((node) => [node.id, node]));
          const content = (node) => JSON.stringify(Object.fromEntries(Object.entries(node).filter(([key]) => !['x', 'y', 'width', 'height', 'collapsed'].includes(key))));
          if (next.nodes.length !== prev.nodes.length || JSON.stringify(next.edges) !== JSON.stringify(prev.edges)
            || next.nodes.some((node) => !original.has(node.id) || content(node) !== content(original.get(node.id)))) {
            show(t('workflowGraphLocked')); return;
          }
        }
        if (next === prev || (next.nodes === prev.nodes && next.edges === prev.edges)) return;
        if (options?.history !== false) rememberProject(prev);
        projectRef.current = next;
        setProject(next);
        if (options?.persist !== false) markDirty();
      }

      function undoProject() {
        const previous = historyRef.current.pop();
        const current = projectRef.current;
        if (!previous || !current) return;
        redoRef.current.push(snapshotProject(current));
        if (redoRef.current.length > 80) redoRef.current.shift();
        historyLockRef.current += 1;
        try {
          projectRef.current = { ...current, nodes: previous.nodes, edges: previous.edges };
          setProject(projectRef.current);
          setSelectedId((id) => previous.nodes.some((node) => node.id === id) ? id : '');
          setSelectedEdge((id) => previous.edges.some((edge) => edge.id === id) ? id : '');
          markDirty();
        } finally {
          historyLockRef.current -= 1;
        }
      }

      function redoProject() {
        const nextSnap = redoRef.current.pop();
        const current = projectRef.current;
        if (!nextSnap || !current) return;
        historyRef.current.push(snapshotProject(current));
        if (historyRef.current.length > 80) historyRef.current.shift();
        historyLockRef.current += 1;
        try {
          projectRef.current = { ...current, nodes: nextSnap.nodes, edges: nextSnap.edges };
          setProject(projectRef.current);
          setSelectedId((id) => nextSnap.nodes.some((node) => node.id === id) ? id : '');
          setSelectedEdge((id) => nextSnap.edges.some((edge) => edge.id === id) ? id : '');
          markDirty();
        } finally {
          historyLockRef.current -= 1;
        }
      }

      function acceptRemote(server) {
        if (!server) return;
        if (dirtyRef.current && projectRef.current) {
          const merged = adoptRemoteGraph(projectRef.current, server);
          projectRef.current = merged;
          setProject(merged);
          noteSeen(merged);
          return;
        }
        const next = { ...server, viewport: viewRef.current };
        projectRef.current = next;
        setProject(next);
        noteSeen(next);
      }

      function screenToWorld(clientX, clientY) {
        const rect = canvasRef.current.getBoundingClientRect();
        const view = viewRef.current;
        return { x: (clientX - rect.left - view.x) / view.zoom, y: (clientY - rect.top - view.y) / view.zoom };
      }

      function connectNodes(current, from, to, forcedRole = '') {
        const fromNode = current.nodes.find((node) => node.id === from);
        const toNode = current.nodes.find((node) => node.id === to);
        if (!fromNode || !toNode) return current;
        if (fromNode?.type === 'lead') {
          show(t('leadLine'));
          return current;
        }
        if (toNode?.type === 'lead' && fromNode?.type !== 'skill') {
          show(t('leadSkill'));
          return current;
        }
        const role = forcedRole || defaultEdgeRole(fromNode, toNode, meta?.nodeTypes);
        if (wouldCreateCycle(current.edges, from, to, role)) {
          show(t('cycle'));
          return current;
        }
        if (current.edges.some((item) => item.from === from && item.to === to && (item.role === 'feedback') === (role === 'feedback'))) return current;
        return { ...current, edges: [...current.edges, { id: createId(), from, to, fromSide: 'right', toSide: 'left', role, scope: 'global' }] };
      }

      function addNode(type, world, connectFrom = null) {
        const current = projectRef.current;
        const spot = placeAt(current?.nodes || [], world.x, world.y, meta?.nodeTypes);
        const node = blankNode(type, spot.x, spot.y, meta?.nodeTypes?.find((item) => item.id === type));
        updateProject((state) => {
          const withNode = { ...state, nodes: [...state.nodes, node] };
          if (!connectFrom?.nodeId) return withNode;
          const from = connectFrom.side === 'right' ? connectFrom.nodeId : node.id;
          const to = connectFrom.side === 'right' ? node.id : connectFrom.nodeId;
          return connectNodes(withNode, from, to);
        });
        setSelectedId(node.id);
        setPicked([node.id]);
        setSelectedEdge('');
        setMenu(null);
      }

      function disconnectPort(nodeId, side) {
        linkCancelRef.current = true;
        setLinking(null);
        setMenu(null);
        setSelectedEdge('');
        updateProject((current) => ({
          ...current,
          edges: current.edges.filter((edge) => side === 'left' ? edge.to !== nodeId : edge.from !== nodeId),
        }));
      }

      function onCanvasDown(event) {
        if (event.target.closest?.(`${UI_GUARD}, .ait-bar`)) return;
        const port = event.target.closest?.('[data-port]');
        if (event.target.closest?.('button, a, input, textarea, select, label, video') && !port) return;
        const card = event.target.closest?.('[data-node]');
        const edge = event.target.closest?.('[data-edge]');
        if (event.button === 0 && spaceRef.current && !port) {
          const start = { x: event.clientX, y: event.clientY, view: { ...viewRef.current } };
          let moved = false;
          const move = (ev) => {
            if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 2) {
              moved = true;
              suspendFocusOnUserCamera();
              setInteracting(true);
            }
            viewRef.current = { ...start.view, x: start.view.x + ev.clientX - start.x, y: start.view.y + ev.clientY - start.y };
            scheduleInteractiveView();
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (viewFrameRef.current && hasRaf()) { cancelAnimationFrame(viewFrameRef.current); viewFrameRef.current = 0; }
            setInteracting(false);
            if (moved) {
              applyView(viewRef.current, { immediate: true });
              markDirty();
            }
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
          return;
        }
        if (port) {
          event.stopPropagation();
          const grabbed = port.dataset.node;
          const grabbedSide = port.dataset.port === 'left' ? 'left' : 'right';
          const grabbedNode = projectRef.current?.nodes.find((node) => node.id === grabbed);
          if (grabbedNode?.type === 'lead' && grabbedSide === 'right') return;
          if (event.button === 2) {
            disconnectPort(grabbed, grabbedSide);
            return;
          }
          if (event.button !== 0) return;
          const acceptSide = grabbedSide === 'left' ? 'right' : 'left';
          linkCancelRef.current = false;
          const world = screenToWorld(event.clientX, event.clientY);
          setLinking({ from: grabbed, side: grabbedSide, x: world.x, y: world.y });
          const move = (ev) => {
            const point = screenToWorld(ev.clientX, ev.clientY);
            setLinking({ from: grabbed, side: grabbedSide, x: point.x, y: point.y });
          };
          const up = (ev) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            if (linkCancelRef.current || (ev.button !== 0 && ev.button !== -1)) {
              setLinking(null);
              return;
            }
            const worldPt = screenToWorld(ev.clientX, ev.clientY);
            const nodes = visibleNodes(projectRef.current?.nodes || []);
            const widthOf = (node) => wideVideoCard(node, meta?.nodeTypes) ? 360 : NODE_WIDTH;
            let other = '';
            let best = 42;
            for (const node of nodes) {
              if (node.id === grabbed) continue;
              const point = portPoint(node, acceptSide, meta?.nodeTypes, measuredSizesRef.current);
              const distance = Math.hypot(point.x - worldPt.x, point.y - worldPt.y);
              if (distance < best) { best = distance; other = node.id; }
            }
            if (!other) {
              const hitCard = [...nodes].reverse().find((node) => {
                if (node.id === grabbed) return false;
                const height = worldRef.current?.querySelector(`article[data-node="${node.id}"]`)?.offsetHeight || 180;
                return worldPt.x >= node.x - 20 && worldPt.x <= node.x + widthOf(node) + 20 && worldPt.y >= node.y - 20 && worldPt.y <= node.y + height + 20;
              });
              other = hitCard?.id || '';
            }
            setLinking(null);
            if (!other || other === grabbed) {
              if (!other && grabbedNode && !projectRef.current?.execution?.graphLocked) {
                const originPt = portPoint(grabbedNode, grabbedSide, meta?.nodeTypes, measuredSizesRef.current);
                if (Math.hypot(worldPt.x - originPt.x, worldPt.y - originPt.y) > 48) {
                  setMenu({
                    x: ev.clientX,
                    y: ev.clientY,
                    world: {
                      x: Math.round(worldPt.x - (grabbedSide === 'right' ? 0 : NODE_WIDTH)),
                      y: Math.round(worldPt.y - 24),
                    },
                    connectFrom: { nodeId: grabbed, side: grabbedSide },
                  });
                }
              }
              return;
            }
            const from = grabbedSide === 'right' ? grabbed : other;
            const to = grabbedSide === 'right' ? other : grabbed;
            updateProject((current) => connectNodes(current, from, to, ev.altKey && current.workflow?.enabled && current.workflow.mode === 'loop' ? 'feedback' : ''));
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          return;
        }
        if (edge) {
          const wire = projectRef.current?.edges.find((item) => item.id === edge.dataset.edge);
          const fromNode = projectRef.current?.nodes.find((node) => node.id === wire?.from);
          if (fromNode?.type === 'lead') return;
          setSelectedEdge(edge.dataset.edge);
          setSelectedId('');
          return;
        }
        if (card) {
          const id = card.dataset.node;
          const already = selectedRef.current === id;
          const group = pickedRef.current.includes(id) && pickedRef.current.length > 1 ? pickedRef.current : [id];
          if (group.length === 1) setPicked(group);
          setSelectedId(group.length === 1 ? id : '');
          selectedRef.current = id;
          setSelectedEdge('');
          if (!already) setOpenId('');
          const origin = projectRef.current.nodes.find((node) => node.id === id);
          if (!origin || event.button !== 0) return;
          if (event.target.closest?.('video, img')) return;
          const moving = new Set(group);
          for (const node of projectRef.current.nodes) {
            if (node.folderId && moving.has(node.folderId)) moving.add(node.id);
          }
          const origins = new Map(projectRef.current.nodes.filter((node) => moving.has(node.id)).map((node) => [node.id, { x: node.x, y: node.y }]));
          const start = { x: event.clientX, y: event.clientY };
          let moved = false;
          let pendingDelta = null;
          const commitDrag = () => {
            if (!pendingDelta) return;
            const { dx, dy } = pendingDelta;
            pendingDelta = null;
            updateProject((current) => ({
              ...current,
              nodes: current.nodes.map((node) => {
                const spot = origins.get(node.id);
                return spot ? { ...node, x: spot.x + dx, y: spot.y + dy } : node;
              }),
            }), { history: historyLockRef.current === 0, persist: false, positionsOnly: true });
            historyLockRef.current += 1;
          };
          const move = (ev) => {
            const zoom = viewRef.current.zoom || 1;
            const dx = (ev.clientX - start.x) / zoom;
            const dy = (ev.clientY - start.y) / zoom;
            if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 3) {
              moved = true;
              suspendFocusOnUserCamera();
              setInteracting(true);
            }
            if (!moved) return;
            pendingDelta = { dx, dy };
            if (!hasRaf()) { commitDrag(); return; }
            if (!dragFrameRef.current) {
              dragFrameRef.current = requestAnimationFrame(() => {
                dragFrameRef.current = 0;
                commitDrag();
              });
            }
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (dragFrameRef.current && hasRaf()) { cancelAnimationFrame(dragFrameRef.current); dragFrameRef.current = 0; }
            commitDrag();
            setInteracting(false);
            historyLockRef.current = 0;
            if (moved) markDirty();
            else if (already && origin.type !== 'lead') setOpenId(id);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
          return;
        }
        if (event.button === 0) {
          const start = { x: event.clientX, y: event.clientY, view: { ...viewRef.current } };
          let moved = false;
          const move = (ev) => {
            if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 3) {
              moved = true;
              suspendFocusOnUserCamera();
              setInteracting(true);
            }
            viewRef.current = { ...start.view, x: start.view.x + ev.clientX - start.x, y: start.view.y + ev.clientY - start.y };
            scheduleInteractiveView();
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (viewFrameRef.current && hasRaf()) { cancelAnimationFrame(viewFrameRef.current); viewFrameRef.current = 0; }
            setInteracting(false);
            if (!moved) {
              setSelectedId('');
              setPicked([]);
              setOpenId('');
              setSelectedEdge('');
            } else {
              applyView(viewRef.current, { immediate: true });
              markDirty();
            }
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
          return;
        }
        if (event.button !== 1) return;
        event.preventDefault();
        setOpenId('');
        setSelectedEdge('');
        setMenu(null);
        const origin = screenToWorld(event.clientX, event.clientY);
        const box = { x: origin.x, y: origin.y, w: 0, h: 0 };
        setMarquee(box);
        const move = (ev) => {
          const point = screenToWorld(ev.clientX, ev.clientY);
          setMarquee({
            x: Math.min(origin.x, point.x),
            y: Math.min(origin.y, point.y),
            w: Math.abs(point.x - origin.x),
            h: Math.abs(point.y - origin.y),
          });
        };
        const up = (ev) => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          const point = screenToWorld(ev.clientX, ev.clientY);
          const left = Math.min(origin.x, point.x);
          const top = Math.min(origin.y, point.y);
          const right = Math.max(origin.x, point.x);
          const bottom = Math.max(origin.y, point.y);
          const visible = visibleNodes(projectRef.current?.nodes || []);
          const hits = visible.filter((node) => {
            const size = nodeSize(node, meta?.nodeTypes);
            return node.x < right && node.x + size.width > left && node.y < bottom && node.y + size.height > top;
          });
          setMarquee(null);
          if (right - left < 4 && bottom - top < 4) {
            setSelectedId('');
            setPicked([]);
            return;
          }
          const ids = hits.map((node) => node.id);
          setPicked(ids);
          setSelectedId(ids.length === 1 ? ids[0] : '');
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }

      function arrange() {
        updateProject((current) => ({ ...current, nodes: layoutNodes(current.nodes, current.edges, meta?.nodeTypes, measuredSizesRef.current) }));
        requestAnimationFrame(() => fit());
      }

      function arrangeFolder(folderId) {
        updateProject((current) => ({ ...current, nodes: layoutFolderMembers(current.nodes, current.edges, folderId, meta?.nodeTypes) }), { positionsOnly: true });
      }

      function focusNode(node) {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect || !node) return;
        suspendFocusOnUserCamera();
        const size = nodeSize(node, meta?.nodeTypes);
        const zoom = Math.max(0.75, Math.min(1, viewRef.current.zoom || 1));
        const target = {
          zoom,
          x: rect.width / 2 - (node.x + size.width / 2) * zoom,
          y: rect.height / 2 - (node.y + size.height / 2) * zoom,
        };
        animateViewTo(target, { onDone: markDirty });
      }

      function viewportCenterWorld() {
        const rect = visibleCanvas() || canvasRef.current?.getBoundingClientRect();
        const view = viewRef.current || { x: 48, y: 48, zoom: 1 };
        const zoom = view.zoom || 1;
        if (!rect) return { x: 80, y: 80 };
        return {
          x: Math.round((rect.width / 2 - view.x) / zoom - NODE_WIDTH / 2),
          y: Math.round((rect.height / 2 - view.y) / zoom - NODE_HEIGHT / 2),
        };
      }

      function openAddMenu(event) {
        event.stopPropagation();
        const rect = event.currentTarget?.getBoundingClientRect?.();
        setMenu({
          x: rect ? rect.left : 80,
          y: rect ? rect.bottom + 6 : 56,
          world: viewportCenterWorld(),
        });
      }

      function deletePickedNodes() {
        const doomed = new Set(pickedRef.current);
        if (!doomed.size) return;
        updateProject((current) => ({
          ...current,
          nodes: current.nodes.filter((node) => !doomed.has(node.id)),
          edges: current.edges.filter((edge) => !doomed.has(edge.from) && !doomed.has(edge.to)),
        }));
        setPicked([]);
        setSelectedId('');
        setOpenId('');
      }

      function deleteSingleNode(nodeId) {
        if (!nodeId) return;
        updateProject((current) => ({
          ...current,
          nodes: current.nodes.filter((node) => node.id !== nodeId),
          edges: current.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
        }));
        setSelectedId((id) => (id === nodeId ? '' : id));
        setOpenId((id) => (id === nodeId ? '' : id));
        setPicked((prev) => prev.filter((id) => id !== nodeId));
      }

      function cycleWireMode() {
        const next = WIRE_MODES[(WIRE_MODES.indexOf(wireMode) + 1) % WIRE_MODES.length];
        writeWireMode(next);
        setWireMode(next);
      }

      function zoomBy(factor) {
        suspendFocusOnUserCamera();
        const rect = canvasRef.current?.getBoundingClientRect();
        const view = viewRef.current;
        const zoom = Math.min(2.5, Math.max(0.02, Number((view.zoom * factor).toFixed(4))));
        const cx = rect ? rect.width / 2 : 0;
        const cy = rect ? rect.height / 2 : 0;
        const wx = (cx - view.x) / view.zoom;
        const wy = (cy - view.y) / view.zoom;
        const next = { zoom, x: cx - wx * zoom, y: cy - wy * zoom };
        viewRef.current = next;
        applyView(next);
        markDirty();
      }

      function resetZoom() {
        suspendFocusOnUserCamera();
        const rect = canvasRef.current?.getBoundingClientRect();
        const view = viewRef.current;
        const zoom = 1;
        const cx = rect ? rect.width / 2 : 0;
        const cy = rect ? rect.height / 2 : 0;
        const wx = (cx - view.x) / (view.zoom || 1);
        const wy = (cy - view.y) / (view.zoom || 1);
        const next = { zoom, x: cx - wx * zoom, y: cy - wy * zoom };
        viewRef.current = next;
        applyView(next);
        markDirty();
      }

      function appFrame() {
        let node = canvasRef.current;
        while (node) {
          const columns = node.style?.gridTemplateColumns || '';
          if (columns.includes('minmax') && columns.split('minmax').length === 3) return node;
          node = node.parentElement;
        }
        return null;
      }

      function toggleFocus() {
        const frame = appFrame();
        if (!frame) return;
        const sidebar = [...frame.children].find((child) => child.className?.toString().includes('sidebarCol'));
        const next = !focused;
        if (next) {
          const columns = getComputedStyle(frame).gridTemplateColumns.trim().split(/\s+/);
          document.documentElement.style.setProperty('--ait-rightbar-width', columns.length >= 3 ? columns.at(-1) : '0px');
          frame.classList.add('ait-focus-frame');
          sidebar?.classList.add('ait-focus-sidebar');
        } else {
          frame.classList.remove('ait-focus-frame');
          sidebar?.classList.remove('ait-focus-sidebar');
        }
        document.documentElement.classList.toggle('ait-theater-focus', next);
        setFocused(next);
      }

      function visibleCanvas() {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return null;
        const content = canvasRef.current.closest('[data-conversation-content]');
        const chat = content?.querySelector(':scope > [data-conversation-scroll]');
        const chatRect = chat?.getBoundingClientRect();
        let right = rect.right;
        let bottom = rect.bottom;
        const covers = (box) => box && box.width > 8 && box.height > 8 && box.left < right - 1 && box.right > rect.left + 1 && box.top < bottom - 1 && box.bottom > rect.top + 1;
        if (covers(chatRect)) {
          const keepLeft = Math.max(rect.left, chatRect.left) - rect.left;
          const keepRight = right - Math.min(right, chatRect.right);
          right = keepLeft >= keepRight ? Math.min(right, chatRect.left) : Math.max(rect.left, chatRect.right);
        }
        const composer = chat?.querySelector('[data-composer-seat]')?.getBoundingClientRect();
        const besideComposer = composer && composer.top > rect.top + 80 && composer.top < rect.bottom && composer.left < rect.right + 24 && composer.right > rect.left - 24;
        if (covers(composer) || besideComposer) bottom = Math.max(rect.top + 120, Math.min(bottom, composer.top));
        return { width: Math.max(160, right - rect.left), height: Math.max(120, bottom - rect.top) };
      }

      function computeFitView() {
        const rect = visibleCanvas();
        const nodes = visibleNodes(projectRef.current?.nodes || []);
        if (!rect) return null;
        if (!nodes.length) return { x: 48, y: 48, zoom: 1 };
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const boxes = [];
        for (const node of nodes) {
          const size = nodeSize(node, meta?.nodeTypes);
          const measured = measuredSizesRef.current.get(node.id);
          const el = worldRef.current?.querySelector?.(`article[data-node="${node.id}"]`);
          const width = el?.offsetWidth || measured?.width || size.width;
          const height = el?.offsetHeight || measured?.height || size.height;
          boxes.push({ x: node.x, y: node.y, width, height });
          minX = Math.min(minX, node.x);
          minY = Math.min(minY, node.y);
          maxX = Math.max(maxX, node.x + width);
          maxY = Math.max(maxY, node.y + height);
        }
        const graphW = Math.max(280, maxX - minX);
        const graphH = Math.max(140, maxY - minY);
        const padX = 56;
        const padY = 48;
        const mapW = 268;
        const mapH = 224;
        const zoom = Math.min(1.25, Math.max(0.02, Math.min((rect.width - padX * 2) / graphW, (rect.height - padY * 2) / graphH)));
        let vx = (rect.width - graphW * zoom) / 2 - minX * zoom;
        let vy = (rect.height - graphH * zoom) / 2 - minY * zoom;
        const hitsMinimap = (tx, ty, z) => boxes.some((box) => {
          const sx1 = box.x * z + tx;
          const sy1 = box.y * z + ty;
          const sx2 = (box.x + box.width) * z + tx;
          const sy2 = (box.y + box.height) * z + ty;
          return sx1 < mapW && sx2 > 0 && sy2 > rect.height - mapH && sy1 < rect.height;
        });
        if (rect.width > mapW + 260 && rect.height > mapH + 180 && hitsMinimap(vx, vy, zoom)) {
          const upRoom = (minY * zoom + vy) - 24;
          const maxBottom = maxY * zoom + vy;
          const neededUp = Math.max(0, maxBottom - (rect.height - mapH - 12));
          if (neededUp > 0 && neededUp <= upRoom) {
            vy -= neededUp;
          } else {
            const availW = rect.width - mapW - padX;
            const availH = rect.height - padY * 2;
            const shiftedZoom = Math.min(1.25, Math.max(0.02, Math.min(availW / graphW, availH / graphH)));
            if (shiftedZoom >= zoom * 0.78) {
              return {
                zoom: shiftedZoom,
                x: mapW + (availW - graphW * shiftedZoom) / 2 - minX * shiftedZoom,
                y: padY + (availH - graphH * shiftedZoom) / 2 - minY * shiftedZoom,
              };
            }
          }
        }
        return { zoom, x: vx, y: vy };
      }

      function fit(options = {}) {
        if (!options?.preserveFocus) suspendFocusOnUserCamera();
        const next = computeFitView();
        if (!next) return;
        viewRef.current = next;
        applyView(next);
        if (options?.persist !== false) markDirty();
      }

      async function retryNode(nodeId) {
        const current = projectRef.current;
        if (!current || !nodeId) return;
        await flushSave(epochRef.current);
        const result = await rpc('retry', { projectId: current.id, nodeId });
        if (result.project) acceptRemote(result.project);
        if (result.ok === false) show(explain(t, result.error, result.detail));
      }

      async function regenerate(targetId = selectedId) {
        const current = projectRef.current;
        const node = current?.nodes.find((item) => item.id === targetId);
        if (!node) { show(t('selectNode')); return; }
        await flushSave(epochRef.current);
        const result = await rpc('generate', { projectId: current.id, nodeId: node.id });
        if (result.project) acceptRemote(result.project);
        if (result.ok === false) show(explain(t, result.error, result.detail || result.project?.nodes?.find((item) => item.id === node.id)?.error));
        else if (result.message) show(result.message);
      }

      async function previewPrompt(targetId = selectedId) {
        const current = projectRef.current;
        const node = current?.nodes.find((item) => item.id === targetId);
        if (!node) return;
        if (dirtyRef.current) await flushSave(epochRef.current);
        const result = await rpc('preview', { projectId: current.id, nodeId: node.id });
        if (result.ok === false) { show(explain(t, result.error, result.detail)); return; }
        const definition = meta?.nodeTypes?.find((item) => item.id === node.type);
        if (node.type === 'agent' || definition?.group === 'agent') {
          const workers = Array.isArray(result.workers) ? result.workers : [];
          const children = workers.filter((item) => item.id !== node.id);
          const parentId = result.parentSessionId || props.sessionId;
          const rows = children.length ? children : workers.length ? workers : current.edges.filter((edge) => edge.role === 'target' && edge.from === node.id).map((edge) => {
            const target = current.nodes.find((item) => item.id === edge.to);
            return { id: edge.to, title: target?.title || edge.to, sessionId: '' };
          });
          setPreview({ nodeId: node.id, nodeType: node.type, title: node.title || typeLabel(t, definition, node.type), workers: rows, parentId, context: result.context, output: node.output, prompt: result.prompt || '', text: result.prompt || '', run: result.run });
          return;
        }
        const latest = projectRef.current?.nodes.find((item) => item.id === node.id) || node;
        const stills = Array.isArray(latest.images) && latest.images.length ? latest.images : [];
        const film = latest.media?.kind === 'video' ? latest.media : null;
        const listed = Boolean(film && stills.some((item) => item === film || (item?.id && film.id && item.id === film.id)));
        const baseMedia = stills.length ? (film && !listed ? [...stills, film] : stills) : latest.media ? [latest.media] : [];
        const declaredMedia = typeof collectDeclaredMedia === 'function' ? collectDeclaredMedia(latest, meta?.nodeTypes) : [];
        const seenMediaUrls = new Set(baseMedia.map((item) => (item?.id ? `/ai-theater/media/${item.id}` : item?.remoteUrl || item?.url || '')).filter(Boolean));
        const extraMedia = declaredMedia.filter((item) => item.url && !seenMediaUrls.has(item.url));
        const media = [...baseMedia, ...extraMedia];
        const prompt = result.ok === false ? '' : (result.prompt || '');
        const body = latest.body || '';
        const text = latest.type === 'skill'
          ? (prompt || body)
          : (prompt.trim() && prompt.trim() !== body.trim() ? [body, prompt].filter(Boolean).join('\n\n') : (body || prompt));
        setPreview({
          nodeId: latest.id,
          nodeType: latest.type,
          title: latest.title || t(TYPE_KEYS[latest.type] || 'typeRecord'),
          prompt,
          text,
          media,
          run: result.run || null,
          workers: result.workers || null,
          context: result.context,
          output: latest.output,
        });
      }

      function acceptRunState(result) {
        if (result.project && result.project.id === projectRef.current?.id) acceptRemote(result.project);
        else if (result.execution && result.projectId === projectRef.current?.id) {
          const next = { ...projectRef.current, execution: result.execution, workflow: result.workflow || projectRef.current.workflow };
          projectRef.current = next;
          setProject(next);
        }
        if (result.revision) revisionRef.current = result.revision;
      }

      async function addMaterials(event) {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        const current = projectRef.current;
        if (!current || !files.length || uploadRef.current) return;
        const controller = new AbortController();
        uploadRef.current = controller;
        setUploading(true);
        let imported = 0;
        try {
          await flushSave(epochRef.current);
          if (dirtyRef.current) return;
          for (const file of files) {
            controller.signal.throwIfAborted();
            if (projectRef.current?.id !== current.id) break;
            const result = await uploadMedia(file, controller.signal, current.id);
            if (projectRef.current?.id !== current.id) break;
            acceptRemote(result.project);
            if (result.revision) revisionRef.current = result.revision;
            imported += 1;
          }
          if (imported) show(`${t('materialsAdded')} ${imported}`);
        } catch (error) {
          if (!controller.signal.aborted) show(`${imported ? `${t('materialsAdded')} ${imported} · ` : ''}${explain(t, error.message, error.detail)}`);
        } finally { if (uploadRef.current === controller) { uploadRef.current = null; setUploading(false); } }
      }

      const stableHandlersRef = useRef(null);
      if (!stableHandlersRef.current) {
        stableHandlersRef.current = {
          onOpenSubagent: (childSessionId) => {
            const owner = stableHandlersRef.current.executionSessionId || stableHandlersRef.current.sessionId;
            if (!childSessionId || !owner || childSessionId === owner) return;
            stableHandlersRef.current.openSubagent?.(childSessionId, owner);
          },
          onToggleFolder: (nodeId) => stableHandlersRef.current.toggleFolder(nodeId),
          onArrangeFolder: (nodeId) => stableHandlersRef.current.arrangeFolder(nodeId),
          onRetry: (nodeId) => stableHandlersRef.current.retry(nodeId),
          onOpenMember: (memberId) => stableHandlersRef.current.openMember(memberId),
        };
      }
      stableHandlersRef.current.sessionId = props.sessionId;
      stableHandlersRef.current.executionSessionId = project?.executionSessionId || '';
      stableHandlersRef.current.openSubagent = props.onOpenSubagent;
      stableHandlersRef.current.toggleFolder = (nodeId) => updateProject((current) => ({ ...current, nodes: current.nodes.map((item) => item.id === nodeId ? { ...item, collapsed: !item.collapsed } : item) }));
      stableHandlersRef.current.arrangeFolder = (nodeId) => arrangeFolder(nodeId);
      stableHandlersRef.current.retry = (nodeId) => retryNode(nodeId);
      stableHandlersRef.current.openMember = (memberId) => { setSelectedId(memberId); focusNode(nodeCollections.nodesById.get(memberId)); };

      const nodeTypeById = useMemoized(() => new Map((Array.isArray(meta?.nodeTypes) ? meta.nodeTypes : []).filter((item) => item?.id).map((item) => [item.id, item])), [meta?.nodeTypes]);

      const nodeCollections = useMemoized(() => {
        const list = project?.nodes || [];
        const nodesById = new Map();
        const membersByFolder = new Map();
        const workersByTemplate = new Map();
        for (const node of list) {
          nodesById.set(node.id, node);
          if (node.folderId) {
            if (!membersByFolder.has(node.folderId)) membersByFolder.set(node.folderId, []);
            membersByFolder.get(node.folderId).push(node);
          }
          if (node.templateId) {
            if (!workersByTemplate.has(node.templateId)) workersByTemplate.set(node.templateId, []);
            workersByTemplate.get(node.templateId).push(node);
          }
        }
        const shownNodes = visibleNodes(list);
        const shownSet = new Set(shownNodes.map((node) => node.id));
        const displayById = new Map();
        for (const node of shownNodes) {
          const workers = node.type === 'agent' ? (workersByTemplate.get(node.id) || []) : [];
          displayById.set(node.id, workers.some((item) => item.status === 'generating') && node.status !== 'generating' ? { ...node, status: 'generating' } : node);
        }
        return { nodesById, shownNodes, shownSet, membersByFolder, workersByTemplate, displayById };
      }, [project?.nodes]);

      const { nodesById, shownNodes, shownSet, membersByFolder, workersByTemplate, displayById } = nodeCollections;
      const leadSkillsById = useMemoized(() => {
        const map = new Map();
        for (const edge of project?.edges || []) {
          if (edge.role !== 'skill') continue;
          const target = nodesById.get(edge.to);
          const source = nodesById.get(edge.from);
          if (target?.type !== 'lead' || source?.type !== 'skill') continue;
          const name = String(source.title || '').trim();
          if (!name) continue;
          if (!map.has(target.id)) map.set(target.id, []);
          const list = map.get(target.id);
          if (!list.includes(name)) list.push(name);
        }
        return map;
      }, [nodesById, project?.edges]);
      const upstreamGenerating = useMemoized(() => generatingUpstreamMap(project, meta?.nodeTypes), [project?.nodes, project?.edges, meta?.nodeTypes]);

      const selected = openId ? nodesById.get(openId) || null : null;
      const selectedWire = project?.edges.find((edge) => edge.id === selectedEdge) || null;
      const graphLocked = project?.execution?.graphLocked === true;
      const currentZoom = viewRef.current.zoom || 1;
      const zoomLod = lodForZoom(currentZoom);
      const isCompact = zoomLod !== 'detail';
      const zoomPercent = `${Math.round(currentZoom * 100)}%`;

      const resolvedGraph = useMemoized(() => {
        const visibleEnd = (id) => {
          if (shownSet.has(id)) return nodesById.get(id) || null;
          const hidden = nodesById.get(id);
          if (hidden?.templateId && shownSet.has(hidden.templateId)) return nodesById.get(hidden.templateId) || null;
          const folder = hidden?.folderId ? nodesById.get(hidden.folderId) : null;
          return folder?.type === 'folder' && folder.collapsed && shownSet.has(folder.id) ? folder : null;
        };
        const boxesById = new Map();
        const obstacles = shownNodes.map((node) => {
          const size = nodeSize(node, meta?.nodeTypes);
          const measured = measuredSizesRef.current.get(node.id);
          const width = measured?.width || size.width;
          const height = measured?.height || size.height;
          const box = { id: node.id, x: node.x, y: node.y, width, height };
          boxesById.set(node.id, box);
          return box;
        });
        const resolvedEdges = [];
        const collapsedByPair = new Map();
        for (const edge of project?.edges || []) {
          const from = visibleEnd(edge.from);
          const to = visibleEnd(edge.to);
          if (!from || !to || from.id === to.id) continue;
          const isCollapsedProxy = from.id !== edge.from || to.id !== edge.to;
          if (!isCollapsedProxy) {
            resolvedEdges.push({ edge, from, to });
            continue;
          }
          const key = `${from.id}\0${to.id}\0${edge.role || 'source'}`;
          const existing = collapsedByPair.get(key);
          const rawFrom = nodesById.get(edge.from);
          const rawTo = nodesById.get(edge.to);
          const priority = (selectedEdge === edge.id ? 4 : 0) + (rawFrom?.status === 'generating' || rawTo?.status === 'generating' ? 2 : 0);
          if (!existing) {
            collapsedByPair.set(key, { index: resolvedEdges.length, priority });
            resolvedEdges.push({ edge, from, to });
          } else if (priority > existing.priority) {
            resolvedEdges[existing.index] = { edge, from, to };
            existing.priority = priority;
          }
        }
        return { obstacles, boxesById, resolvedEdges };
      }, [shownNodes, nodesById, shownSet, project?.edges, sizeVersion, meta?.nodeTypes, selectedEdge]);

      const { resolvedEdges } = resolvedGraph;

      const activeFocus = useMemoized(() => computeActiveFocus(project, {
        shownNodes,
        nodesById,
        workersByTemplate,
        membersByFolder,
        resolvedEdges,
        nodeTypes: meta?.nodeTypes,
        measuredSizes: measuredSizesRef.current,
      }), [project?.nodes, project?.edges, shownNodes, nodesById, workersByTemplate, membersByFolder, resolvedEdges, meta?.nodeTypes, sizeVersion]);

      const isFocusActive = Boolean(focusAgentMode && !focusSuspended && activeFocus.activeNodeIds.size > 0);
      focusStateRef.current = {
        mode: focusAgentMode,
        suspended: focusSuspended,
        hasActiveFocus: activeFocus.activeNodeIds.size > 0,
        active: isFocusActive,
      };

      const transitionNodeSet = useMemoized(() => new Set(focusTransition.nodes), [focusTransition.nodes]);
      const transitionEdgeSet = useMemoized(() => new Set(focusTransition.edges), [focusTransition.edges]);
      const focusSelection = useMemoized(() => {
        const keepNodeIds = [];
        if (openId) keepNodeIds.push(openId);
        if (linking?.from) keepNodeIds.push(linking.from);
        return selectFocusRenderSets(shownNodes, resolvedEdges, activeFocus, {
          focusActive: isFocusActive,
          transitionNodeIds: transitionNodeSet,
          transitionEdgeIds: transitionEdgeSet,
          keepNodeIds,
        });
      }, [shownNodes, resolvedEdges, activeFocus, isFocusActive, transitionNodeSet, transitionEdgeSet, openId, linking?.from]);

      const routedEdges = useMemoized(() => {
        const { obstacles, boxesById } = resolvedGraph;
        const routeMode = wireMode === 'bezier' ? 'bezier' : 'smoothstep';
        return routeGraphEdges(focusSelection.edges, obstacles, boxesById, {
          mode: routeMode,
          nodeTypes: meta?.nodeTypes,
          measuredSizes: measuredSizesRef.current,
        });
      }, [resolvedGraph, focusSelection.edges, wireMode, meta?.nodeTypes]);

      const activeFrameBounds = activeFocus.contextBounds || activeFocus.bounds;
      const focusBoundsKey = activeFrameBounds
        ? `${Math.round(activeFrameBounds.minX / 16)},${Math.round(activeFrameBounds.minY / 16)},${Math.round(activeFrameBounds.maxX / 16)},${Math.round(activeFrameBounds.maxY / 16)}`
        : '';

      useEffect(() => {
        if (boot !== 'ready' || !project?.id) return undefined;
        if (!focusAgentMode) {
          clearTimeout(focusTimerRef.current);
          clearTimeout(focusFadeTimerRef.current);
          clearTimeout(focusReleaseTimerRef.current);
          if (focusTransition.nodes.length || focusTransition.edges.length) setFocusTransition({ nodes: [], edges: [] });
          return undefined;
        }
        if (focusSuspended) {
          clearTimeout(focusTimerRef.current);
          clearTimeout(focusReleaseTimerRef.current);
          if (activeFocus.activeNodeIds.size === 0) {
            hadActiveFocusRef.current = false;
            prevFocusRef.current = { signature: '', nodeIds: [], edgeIds: [] };
            setFocusSuspended(false);
          }
          return undefined;
        }
        if (activeFocus.activeNodeIds.size > 0 && activeFocus.bounds) {
          clearTimeout(focusReleaseTimerRef.current);
          hadActiveFocusRef.current = true;
          const prev = prevFocusRef.current;
          if (prev.signature && prev.signature !== activeFocus.signature) {
            const departingNodes = prev.nodeIds.filter((id) => !activeFocus.activeNodeIds.has(id) && !activeFocus.contextNodeIds?.has?.(id));
            const departingEdges = prev.edgeIds.filter((id) => !activeFocus.activeEdgeIds.has(id) && !activeFocus.contextEdgeIds?.has?.(id));
            clearTimeout(focusFadeTimerRef.current);
            if (departingNodes.length || departingEdges.length) {
              setFocusTransition({ nodes: departingNodes, edges: departingEdges });
              focusFadeTimerRef.current = setTimeout(() => {
                setFocusTransition({ nodes: [], edges: [] });
              }, 560);
            } else if (focusTransition.nodes.length || focusTransition.edges.length) {
              setFocusTransition({ nodes: [], edges: [] });
            }
          }
          prevFocusRef.current = {
            signature: activeFocus.signature,
            nodeIds: [...activeFocus.activeNodeIds, ...(activeFocus.contextNodeIds || [])],
            edgeIds: [...activeFocus.activeEdgeIds, ...(activeFocus.contextEdgeIds || [])],
          };
          clearTimeout(focusTimerRef.current);
          focusTimerRef.current = setTimeout(() => {
            const rect = visibleCanvas() || canvasRef.current?.getBoundingClientRect?.();
            if (!rect) return;
            const insetRight = (openId || selectedEdge) && rect.width > 640 ? 384 : 0;
            let insetTop = 56;
            const avoidRects = [];
            const canvasNode = canvasRef.current;
            const hostRect = canvasNode?.getBoundingClientRect?.();
            if (canvasNode && hostRect && typeof canvasNode.querySelector === 'function') {
              const mapEl = canvasNode.querySelector('.ait-map');
              const mapRect = mapEl?.getBoundingClientRect?.();
              if (mapRect && mapRect.width > 0 && mapRect.height > 0) {
                avoidRects.push({
                  left: Math.max(0, mapRect.left - hostRect.left),
                  top: Math.max(0, mapRect.top - hostRect.top),
                  right: Math.min(rect.width, mapRect.right - hostRect.left),
                  bottom: Math.min(rect.height, mapRect.bottom - hostRect.top),
                });
              }
              const pillEl = canvasNode.querySelector('.ait-focus-pill');
              const pillRect = pillEl?.getBoundingClientRect?.();
              if (pillRect && pillRect.width > 0 && pillRect.height > 0) {
                insetTop = Math.max(insetTop, Math.ceil(pillRect.bottom - hostRect.top) + 12);
              }
            }
            const target = selectFocusViewport(activeFocus, rect, {
              insetTop,
              insetBottom: 16,
              insetRight,
              avoidRects,
            });
            if (target && viewportNeedsMove(viewRef.current, target, rect)) {
              animateViewTo(target);
            }
          }, 75);
          return () => clearTimeout(focusTimerRef.current);
        }
        clearTimeout(focusTimerRef.current);
        clearTimeout(focusFadeTimerRef.current);
        if (focusTransition.nodes.length || focusTransition.edges.length) setFocusTransition({ nodes: [], edges: [] });
        if (hadActiveFocusRef.current) {
          clearTimeout(focusReleaseTimerRef.current);
          focusReleaseTimerRef.current = setTimeout(() => {
            hadActiveFocusRef.current = false;
            prevFocusRef.current = { signature: '', nodeIds: [], edgeIds: [] };
            const rect = visibleCanvas() || canvasRef.current?.getBoundingClientRect?.();
            const fullFit = computeFitView();
            if (fullFit && rect && viewportNeedsMove(viewRef.current, fullFit, rect)) {
              animateViewTo(fullFit);
            }
          }, 650);
        }
        return undefined;
      }, [boot, project?.id, focusAgentMode, focusSuspended, activeFocus.signature, focusBoundsKey, openId, selectedEdge]);

      if (boot === 'loading') {
        return h('div', { className: 'ait-root' },
          h('div', { className: 'ait-state-card' },
            h('div', { className: 'ait-state-icon', 'aria-hidden': true }, h(PanelIcon, { size: 22 })),
            h('p', { className: 'ait-state-title' }, t('loading')),
          ),
        );
      }
      if (boot === 'error') {
        return h('div', { className: 'ait-root' },
          h('div', { className: 'ait-state-card is-error' },
            h('div', { className: 'ait-state-icon', 'aria-hidden': true }, h(PanelIcon, { size: 22 })),
            h('p', { className: 'ait-state-title' }, t('loadFailed')),
            bootError ? h('p', { className: 'ait-state-desc' }, bootError) : null,
            h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: load }, t('retry')),
          ),
        );
      }

      const focusNodeId = hoverId || openId || selectedId;
      const connectedEdges = new Set();
      const connectedNodes = new Set();
      if (focusNodeId) {
        connectedNodes.add(focusNodeId);
        for (const item of resolvedEdges) {
          if (item.from.id === focusNodeId || item.to.id === focusNodeId) {
            connectedEdges.add(item.edge.id);
            connectedNodes.add(item.from.id);
            connectedNodes.add(item.to.id);
          }
        }
      }
      const focusEdgeId = hoverEdgeId || selectedEdge;
      if (focusEdgeId) {
        const hit = resolvedEdges.find((item) => item.edge.id === focusEdgeId);
        if (hit) {
          connectedEdges.add(hit.edge.id);
          connectedNodes.add(hit.from.id);
          connectedNodes.add(hit.to.id);
        }
      }
      const hasWireSpotlight = connectedEdges.size > 0;
      const dimUnrelatedCards = hasWireSpotlight && Boolean(hoverId || hoverEdgeId || selectedEdge);

      const edgeTypeById = new Map((project?.edgeTypes || []).map((item) => [item.id, item]));
      const customEdgeAccents = new Map();
      for (const item of project?.edgeTypes || []) {
        const hex = validHex(item?.accent);
        if (hex) customEdgeAccents.set(item.id, hex);
      }

      const hostRect = hostSizeRef.current || canvasRef.current?.getBoundingClientRect();
      const renderedNodes = isFocusActive
        ? focusSelection.nodes
        : (shownNodes.length > 64 && hostRect)
          ? (() => {
            const pad = 960 / currentZoom;
            const vMinX = -viewRef.current.x / currentZoom - pad;
            const vMinY = -viewRef.current.y / currentZoom - pad;
            const vMaxX = (-viewRef.current.x + hostRect.width) / currentZoom + pad;
            const vMaxY = (-viewRef.current.y + hostRect.height) / currentZoom + pad;
            return shownNodes.filter((node) => {
              if (node.id === selectedId || node.id === openId || node.id === hoverId || picked.includes(node.id) || linking?.from === node.id) return true;
              const size = measuredSizesRef.current.get(node.id) || nodeSize(node, meta?.nodeTypes);
              return node.x + size.width >= vMinX && node.x <= vMaxX && node.y + size.height >= vMinY && node.y <= vMaxY;
            });
          })()
          : shownNodes;

      const wireModeTitle = wireMode === 'bezier' ? tr(t, 'wireModeBezier', 'Curved wires') : tr(t, 'wireModeSmoothstep', 'Orthogonal wires');
      const wireScale = Math.max(0.75, Math.min(2.6, 1 / Math.max(0.38, currentZoom)));
      const focusAgentTitle = focusAgentMode
        ? (focusSuspended ? `${tr(t, 'focusAgentSuspended', 'Auto-follow paused')} · ${tr(t, 'focusAgentResume', 'Re-lock focus')} (G)` : `${tr(t, 'focusAgentOn', 'Agent focus mode: On')} (G)`)
        : `${tr(t, 'focusAgentOff', 'Agent focus mode: Off')} (G)`;
      const projectPaused = typeof project?.paused === 'boolean' ? project.paused : meta?.settings?.paused === true;
      const workflowPaused = project?.execution?.status === 'paused' || (project?.workflow?.enabled === true && project?.workflow?.status === 'paused');
      const workflowTerminal = ['complete', 'completed', 'exhausted'].includes(project?.execution?.status)
        || (project?.workflow?.enabled === true && ['complete', 'completed', 'exhausted'].includes(project?.workflow?.status));
      const effectivePaused = projectPaused || workflowPaused;
      const canResumeWorkflow = workflowPaused
        && Array.isArray(project?.execution?.controls)
        && project.execution.controls.some((item) => item?.action === 'resume' && !item.confirmation);
      const hasIncompleteNodes = shownNodes.some((node) => !['lead', 'skill', 'folder', 'team', 'record'].includes(node.type) && !node.frozen && node.status !== 'done' && node.status !== 'skipped');
      const hasGeneratingNodes = shownNodes.some((node) => node.status === 'generating');
      const settledWorkflowRunning = !workflowTerminal && !effectivePaused
        && (project?.execution?.status === 'running' || project?.execution?.status === 'revising')
        && !hasIncompleteNodes && !hasGeneratingNodes && meta?.scheduler?.status === 'idle';
      const liveExecution = !workflowTerminal && !settledWorkflowRunning && (project?.execution?.status === 'running' || project?.execution?.status === 'revising');
      const canStartReady = project?.execution?.status === 'ready'
        && Array.isArray(project?.execution?.controls)
        && project.execution.controls.some((item) => item?.action === 'start' && !item.confirmation);
      const showPauseControl = !canStartReady && (projectPaused || workflowPaused || (!workflowTerminal && (liveExecution || hasIncompleteNodes)));
      const showPausedRun = (projectPaused && liveExecution) || (workflowPaused && !workflowTerminal);
      const displayRunStatus = settledWorkflowRunning ? 'complete' : (showPausedRun ? 'paused' : project?.execution?.status);
      const startReadyRun = async () => {
        if (!project?.id) return;
        try {
          const result = await rpc('workflowControl', { projectId: project.id, action: 'start' });
          if (result?.ok === false) { show(explain(t, result.error, result.detail)); return; }
          const state = await rpc('state');
          if (state?.ok !== false) applyCanvasState(state);
        } catch (error) { show(explain(t, error.message, error.detail)); }
      };
      const exportWorkflowFile = async (format) => {
        if (!project?.id) return;
        try {
          const method = format === 'python' ? 'exportPython' : 'exportGraphdown';
          const result = await rpc(method, { projectId: project.id });
          if (!result?.ok || typeof result.code !== 'string') { show(explain(t, result?.error, result?.detail)); return; }
          const ext = format === 'python' ? '.py' : '.gd.md';
          const mime = format === 'python' ? 'text/x-python;charset=utf-8' : 'text/markdown;charset=utf-8';
          downloadTextFile(`${workflowSlug(project.title)}${ext}`, result.code, mime);
          show(tr(t, 'exportedNotice', 'Workflow exported'));
        } catch (error) { show(explain(t, error.message, error.detail)); }
      };
      const importWorkflowFile = async (event) => {
        const file = event?.target?.files?.[0];
        if (event?.target) event.target.value = '';
        if (!file) return;
        try {
          const text = await file.text();
          const lower = String(file.name || '').toLowerCase();
          let result;
          if (lower.endsWith('.json')) result = await rpc('importOrchestration', { orchestration: JSON.parse(text) });
          else if (lower.endsWith('.py')) result = await rpc('compilePython', { code: text, dryRun: false });
          else result = await rpc('compileGraphdown', { code: text, dryRun: false });
          if (result?.ok === false) { show(explain(t, result.error, result.detail)); return; }
          const state = result?.project ? result : await rpc('state');
          if (state?.ok !== false) applyCanvasState(state);
          show(tr(t, 'importedNotice', 'Workflow imported'));
        } catch (error) { show(explain(t, error.message, error.detail)); }
      };
      const togglePause = async () => {
        if (workflowPaused && canResumeWorkflow && project?.id) {
          try {
            if (projectPaused) {
              const unpaused = await rpc('controls', { paused: false, projectId: project.id });
              if (!unpaused?.ok) return;
            }
            const result = await rpc('workflowControl', { projectId: project.id, action: 'resume' });
            if (result?.ok === false) { show(explain(t, result.error, result.detail)); return; }
            const state = await rpc('state');
            if (state?.ok !== false) applyCanvasState(state);
          } catch (error) { show(explain(t, error.message, error.detail)); }
          return;
        }
        if (workflowPaused && !projectPaused) {
          setRunOpen(true);
          return;
        }
        const result = await rpc('controls', { paused: !projectPaused, ...(project?.id ? { projectId: project.id } : {}) });
        if (!result?.ok) return;
        const flags = pauseFlags(result);
        if (projectRef.current && typeof flags.nextProjectPaused === 'boolean') {
          const current = projectRef.current;
          const returned = flags.returnedProject;
          const next = returned && returned.id === current.id && Array.isArray(returned.nodes)
            ? { ...current, ...returned, paused: flags.nextProjectPaused, viewport: current.viewport || returned.viewport }
            : { ...current, paused: flags.nextProjectPaused };
          projectRef.current = next;
          setProject(next);
        }
        setMeta((currentMeta) => {
          const base = currentMeta || {};
          const active = projectRef.current;
          const projects = Array.isArray(result.projects)
            ? result.projects
            : (Array.isArray(base.projects) && active?.id && typeof flags.nextProjectPaused === 'boolean'
              ? base.projects.map((item) => item?.id === active.id ? { ...item, paused: flags.nextProjectPaused } : item)
              : base.projects);
          return {
            ...base,
            ...(active && typeof flags.nextProjectPaused === 'boolean' ? { project: active } : {}),
            ...(projects ? { projects } : {}),
            settings: {
              ...(base.settings || {}),
              ...(typeof flags.nextSettingsPaused === 'boolean' ? { paused: flags.nextSettingsPaused } : {}),
              autoRetry: result.autoRetry,
            },
          };
        });
      };

      const searchMatches = searchOpen ? (() => {
        const q = searchQuery.trim().toLowerCase();
        return shownNodes.filter((node) => {
          if (!q) return true;
          const def = Array.isArray(meta?.nodeTypes) ? meta.nodeTypes.find((item) => item?.id === node.type) : null;
          const kind = typeLabel(t, def, node.type).toLowerCase();
          return (node.title || '').toLowerCase().includes(q)
            || kind.includes(q)
            || (node.type || '').toLowerCase().includes(q)
            || (node.role || '').toLowerCase().includes(q)
            || (node.body || node.prompt || '').toLowerCase().includes(q);
        });
      })() : [];

      return h('section', { className: 'ait-root', 'aria-label': t('title') },
        h('header', { className: 'ait-bar' },
          h('div', { className: 'ait-bar-left' },
            h(Button, {
              className: 'ait-project-trigger',
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'aria-haspopup': 'menu',
              onClick: (event) => {
                event.stopPropagation();
                const rect = event.currentTarget.getBoundingClientRect();
                setMenu({ kind: 'project', x: rect.left, y: rect.bottom + 6, world: { x: 80, y: 80 } });
              },
            },
              renderIcon('layers', 15),
              h('span', { className: 'ait-project-title' }, displayProjectTitle(t, project?.title)),
              renderIcon('chevronDown', 14),
            ),
            h('span', { className: 'ait-bar-stats', 'aria-hidden': true },
              `${shownNodes.length} ${countUnit(t, shownNodes.length, 'nodeCountSingular', 'nodeCountUnit', 'node', 'nodes')} · ${(project?.edges || []).length} ${countUnit(t, (project?.edges || []).length, 'edgeCountSingular', 'edgeCountUnit', 'link', 'links')}`,
            ),
          ),
          h('div', { className: 'ait-bar-center' },
            graphLocked ? null : h(React.Fragment, null,
              h(Button, {
                className: 'ait-add-btn ait-bar-action',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                'aria-haspopup': 'menu',
                'aria-label': t('add'),
                title: t('add'),
                onClick: openAddMenu,
              }, renderIcon('plus', 14), h('span', { className: 'ait-bar-action-label' }, t('add'))),
              h(Button, {
                className: 'ait-bar-action',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                disabled: uploading,
                'aria-label': t(uploading ? 'materialsUploading' : 'addMaterials'),
                title: t(uploading ? 'materialsUploading' : 'addMaterials'),
                onClick: () => materialInputRef.current?.click(),
              }, renderIcon('upload', 14), h('span', { className: 'ait-bar-action-label' }, t(uploading ? 'materialsUploading' : 'addMaterials'))),
              h('input', {
                ref: materialInputRef,
                type: 'file',
                hidden: true,
                multiple: true,
                accept: 'video/mp4,video/webm,image/png,image/jpeg,image/webp',
                'aria-label': t('addMaterials'),
                onChange: addMaterials,
              }),
              h('input', {
                ref: workflowInputRef,
                type: 'file',
                hidden: true,
                accept: '.gd.md,.graphdown,.md,.py,.json',
                'aria-label': tr(t, 'importWorkflow', 'Import workflow'),
                onChange: importWorkflowFile,
              }),
              h(Button, {
                className: 'ait-bar-action',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                disabled: shownNodes.length < 2,
                'aria-label': t('arrange'),
                title: t('arrange'),
                onClick: arrange,
              }, renderIcon('arrange', 14), h('span', { className: 'ait-bar-action-label' }, t('arrange'))),
            ),
          ),
          h('div', { className: 'ait-bar-right' },
            h('div', { className: 'ait-bar-tools' },
              shownNodes.length > 0 ? h(Button, {
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                'aria-label': tr(t, 'searchNodes', 'Find node'),
                title: `${tr(t, 'searchNodes', 'Find node')} (Ctrl/Cmd+K)`,
                onClick: () => setSearchOpen(true),
              }, renderIcon('search', 14)) : null,
              Array.isArray(project?.nodeTypeErrors) && project.nodeTypeErrors.length ? h(Button, {
                className: 'ait-status-pill',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                'data-run-status': 'blocked',
                onClick: () => show(project.nodeTypeErrors.map((item) => `${item.id || `#${item.index}`}: ${item.detail || item.error}`).join(' · ')),
              },
                h('span', { className: 'ait-status-dot', 'aria-hidden': true }),
                h('span', null, `${tr(t, 'typeErrors', 'Blocked types')} ${project.nodeTypeErrors.length}`),
              ) : null,
              project?.blockingAlert?.id ? h(Button, {
                className: 'ait-status-pill ait-alert-pill',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                'data-alert-severity': project.blockingAlert.severity === 'fatal' || project.blockingAlert.pausedCanvas ? 'fatal' : 'blocked',
                onClick: () => setDismissedAlertId(''),
              },
                renderIcon('alertTriangle', 13),
                h('span', null, project.blockingAlert.severity === 'fatal' || project.blockingAlert.pausedCanvas ? tr(t, 'alertPillFatal', 'Halted') : tr(t, 'alertPillBlocked', 'Blocked')),
              ) : null,
            ),
            project?.execution && project.execution.status !== 'idle' ? h(Button, {
              className: 'ait-status-pill',
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'data-status': showPausedRun ? 'paused' : undefined,
              'data-run-status': displayRunStatus,
              'aria-label': t('runDetails'),
              onClick: () => setRunOpen(true),
            },
              h('span', { className: 'ait-status-dot', 'aria-hidden': true }),
              h('span', null, statusLabel(t, displayRunStatus)),
              project.execution.maxRounds ? h('span', { className: 'ait-status-round' }, `${project.execution.round || 0}/${project.execution.maxRounds}`) : null,
            ) : null,
            canStartReady ? h(Button, {
              className: 'ait-start-btn',
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'aria-label': tr(t, 'startRun', 'Start'),
              title: tr(t, 'startRun', 'Start'),
              onClick: startReadyRun,
            }, renderIcon('play', 14), h('span', null, tr(t, 'startRun', 'Start'))) : (showPauseControl ? h(Button, {
              className: `ait-pause-btn${effectivePaused ? ' is-paused' : ''}`,
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'aria-label': effectivePaused ? t('resume') : t('pause'),
              title: effectivePaused ? t('resume') : t('pause'),
              onClick: togglePause,
            }, renderIcon(effectivePaused ? 'play' : 'pause', 14), h('span', null, effectivePaused ? t('resume') : t('pause'))) : null),
            props.embedded ? null : h(Button, {
              className: 'ait-bar-action',
              variant: 'ghost',
              size: 'sm',
              type: 'button',
              'aria-label': t('chat'),
              title: t('chat'),
              onClick: () => props.onChat(),
            }, renderIcon('chat', 14), h('span', { className: 'ait-bar-action-label' }, t('chat'))),
          ),
        ),
        h('div', { className: 'ait-body' },
          h('div', {
            className: 'ait-canvas',
            'data-zoom-lod': zoomLod,
            ref: canvasRef,
            onDragOver: (event) => { if (Array.from(event.dataTransfer?.types || []).includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } },
            onDrop: (event) => {
              if (!event.dataTransfer?.files?.length) return;
              event.preventDefault();
              if (projectRef.current?.execution?.graphLocked) { show(t('workflowGraphLocked')); return; }
              addMaterials({ target: { files: event.dataTransfer.files, value: '' } });
            },
            onPointerDown: onCanvasDown,
            onDoubleClick: (event) => {
              if (event.target.closest?.(`[data-node], [data-port], [data-edge], ${UI_GUARD}`)) return;
              if (projectRef.current?.execution?.graphLocked) { show(t('workflowGraphLocked')); return; }
              const world = screenToWorld(event.clientX, event.clientY);
              setMenu({ x: event.clientX, y: event.clientY, world });
            },
            onPointerOver: (event) => {
              if (interactingRef.current) return;
              const card = event.target.closest?.('[data-node]');
              const edge = event.target.closest?.('[data-edge]');
              const nextNode = card?.dataset.node || '';
              const nextEdge = edge?.dataset.edge || '';
              if (nextNode !== hoverId) setHoverId(nextNode);
              if (nextEdge !== hoverEdgeId) setHoverEdgeId(nextEdge);
            },
            onPointerLeave: () => {
              if (hoverId) setHoverId('');
              if (hoverEdgeId) setHoverEdgeId('');
            },
            onContextMenu: (event) => {
              if (event.target.closest?.(UI_GUARD)) return;
              event.preventDefault();
              const port = event.target.closest?.('[data-port]');
              if (port) {
                const side = port.dataset.port === 'left' ? 'left' : 'right';
                const owner = nodesById.get(port.dataset.node);
                if (owner?.type === 'lead' && side === 'right') return;
                disconnectPort(port.dataset.node, side);
                return;
              }
              linkCancelRef.current = true;
              setLinking(null);
              const world = screenToWorld(event.clientX, event.clientY);
              setMenu({ x: event.clientX, y: event.clientY, world });
            },
          },
            h('div', { className: 'ait-grid', 'aria-hidden': true },
              h('div', {
                className: 'ait-grid-layer',
                ref: gridLayerRef,
                style: { transform: gridTransform(viewRef.current) },
              }),
            ),
            h('div', {
              className: 'ait-world',
              ref: worldRef,
              style: {
                transform: `translate3d(${viewRef.current.x}px, ${viewRef.current.y}px, 0) scale(${currentZoom})`,
              },
            },
              marquee && marquee.w + marquee.h > 0 ? h('div', { className: 'ait-marquee', style: { left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h } }) : null,
              h('svg', { className: `ait-wires${hasWireSpotlight || isFocusActive ? ' has-focus' : ''}${isFocusActive ? ' is-agent-focus' : ''}` },
                h('defs', null,
                  arrowMarker('ait-arrow-default', 'var(--ait-wire-default, #8b95a5)'),
                  arrowMarker('ait-arrow-active', 'var(--ait-accent, var(--dsw-alias-brand-primary))'),
                  arrowMarker('ait-arrow-skill', 'var(--ait-cat-skill, #b87014)'),
                  arrowMarker('ait-arrow-feedback', 'var(--dsw-alias-state-warn-primary, #d97706)'),
                  ...[...customEdgeAccents.entries()].map(([id, hex]) => arrowMarker(`ait-arrow-custom-${id}`, hex)),
                ),
                routedEdges.map(({ edge, routed, span, labelOverlapsCard }) => {
                  const d = routed.d;
                  const edgeDef = edge.type ? edgeTypeById.get(edge.type) : null;
                  const customHex = validHex(edgeDef?.accent);
                  const isSelected = edge.id === selectedEdge;
                  const isHovered = edge.id === hoverEdgeId || Boolean(hoverId && (edge.from === hoverId || edge.to === hoverId));
                  const isExecutingEdge = activeFocus.activeEdgeIds.has(edge.id);
                  const isContextEdge = isFocusActive && !isExecutingEdge && Boolean(activeFocus.contextEdgeIds?.has?.(edge.id));
                  const isFlowing = isExecutingEdge;
                  const isFocusFading = isFocusActive && !isExecutingEdge && !isContextEdge;
                  const isSkill = edge.role === 'skill';
                  const isTarget = edge.role === 'target';
                  const isFeedback = edge.role === 'feedback';
                  const isActive = isFocusActive
                    ? isExecutingEdge
                    : (isFlowing || isSelected || isHovered || connectedEdges.has(edge.id));
                  const stroke = isFocusFading
                    ? 'var(--ait-wire-default, var(--dsw-alias-label-secondary))'
                    : customHex
                      ? customHex
                      : isFeedback
                        ? 'var(--dsw-alias-state-warn-primary, #d97706)'
                        : isSkill
                          ? 'var(--ait-cat-skill, #b87014)'
                          : isActive
                            ? 'var(--ait-accent, var(--dsw-alias-brand-primary))'
                            : 'var(--ait-wire-default, var(--dsw-alias-label-secondary))';
                  const markerId = isFocusFading
                    ? 'ait-arrow-default'
                    : customHex
                      ? `ait-arrow-custom-${edgeDef.id}`
                      : isFeedback
                        ? 'ait-arrow-feedback'
                        : isSkill
                          ? 'ait-arrow-skill'
                          : isActive
                            ? 'ait-arrow-active'
                            : 'ait-arrow-default';
                  const baseWidth = isFocusFading ? 1.4 : (isSelected ? 2.5 : (isFlowing || isActive ? 2.2 : isContextEdge ? 1.75 : isTarget ? 1.85 : isSkill ? 1.35 : 1.65));
                  const hit = h('path', {
                    key: `${edge.id}-hit`,
                    className: 'ait-wire-hit',
                    'data-edge': edge.id,
                    d,
                    fill: 'none',
                    stroke: 'transparent',
                    strokeWidth: Math.round(14 * wireScale),
                  });
                  const wire = h('path', {
                    key: `${edge.id}-path`,
                    className: `ait-wire-path${isSkill ? ' is-skill' : ''}${isActive ? ' is-active' : ''}${isContextEdge ? ' is-focus-context' : ''}${isFocusFading ? ' is-focus-fading' : ''}`,
                    'data-edge': edge.id,
                    d,
                    fill: 'none',
                    stroke,
                    strokeWidth: Number((baseWidth * wireScale).toFixed(2)),
                    strokeOpacity: isFocusFading ? 0.12 : (isActive ? 0.98 : isContextEdge ? 0.56 : (isSkill ? 0.42 : (isTarget || isFeedback ? 0.78 : 0.62))),
                    strokeDasharray: wireDashArray(edge, edgeDef, isFlowing),
                    markerEnd: `url(#${markerId})`,
                  });
                  const roleKey = EDGE_ROLE_KEYS.get(edge.role || 'source');
                  const roleText = edgeDef?.label || (roleKey ? t(roleKey) : (edge.role || ''));
                  const showLabel = Boolean(roleText) && (isSelected || (!labelOverlapsCard && zoomLod !== 'overview' && (isFeedback || (isHovered && span >= 88 && (edgeDef?.label || (edge.role && edge.role !== 'source'))))));
                  const labelNode = showLabel ? (() => {
                    const pillW = approxTextWidth(roleText);
                    return h('g', {
                      key: `${edge.id}-label`,
                      className: `ait-wire-label${isSelected ? ' is-selected' : ''}${isSkill ? ' is-skill' : ''}`,
                      transform: `translate(${routed.midX}, ${routed.midY})`,
                      'data-edge': edge.id,
                      pointerEvents: 'all',
                    },
                      h('rect', { x: -pillW / 2, y: -10, width: pillW, height: 20, rx: 10 }),
                      h('text', { x: 0, y: 0.5, textAnchor: 'middle', dominantBaseline: 'central' }, roleText),
                    );
                  })() : null;
                  const pulse = (className) => h('path', { key: `${edge.id}-${className}`, className, d, fill: 'none', pathLength: 100 });
                  return h(React.Fragment, { key: edge.id },
                    hit,
                    wire,
                    isFlowing ? pulse('ait-fiber-glow') : null,
                    isFlowing ? pulse('ait-fiber') : null,
                    labelNode,
                  );
                }),
                linking ? (() => {
                  const from = nodesById.get(linking.from);
                  if (!from) return null;
                  const fromSide = linking.side === 'left' ? 'left' : 'right';
                  const toSide = fromSide === 'left' ? 'right' : 'left';
                  const start = portPoint(from, fromSide, meta?.nodeTypes, measuredSizesRef.current);
                  return h(React.Fragment, null,
                    h('path', {
                      className: 'ait-linking-path',
                      d: curve(start.x, start.y, linking.x, linking.y, fromSide, toSide),
                      fill: 'none',
                      stroke: 'var(--ait-accent, var(--dsw-alias-brand-primary))',
                      strokeWidth: Number((2 * wireScale).toFixed(2)),
                      strokeDasharray: '6 4',
                    }),
                    h('circle', {
                      className: 'ait-linking-dot',
                      cx: linking.x,
                      cy: linking.y,
                      r: 4,
                      fill: 'var(--ait-accent, var(--dsw-alias-brand-primary))',
                    }),
                  );
                })() : null,
              ),
              renderedNodes.map((node) => {
                const members = node.type === 'folder' ? (membersByFolder.get(node.id) || []) : null;
                const workers = node.type === 'agent' ? (workersByTemplate.get(node.id) || []) : null;
                const nodeTypes = meta?.nodeTypes;
                const upstream = node.status === 'generating' ? null : (upstreamGenerating.get(node.id) || null);
                const typeDef = nodeTypeById.get(node.type) || null;
                const progress = (node.status === 'generating' || upstream)
                  ? estimateMediaProgress((node.status === 'generating' ? node : upstream).lastRequest?.at, now)
                  : null;
                const isSingleSelected = node.id === selectedId && picked.length <= 1 && openId !== node.id && !graphLocked && zoomLod !== 'overview';
                const canRunNode = !['lead', 'skill', 'folder', 'team', 'agent'].includes(node.type) && !node.frozen && node.status !== 'generating';
                const quickBar = isSingleSelected && node.type !== 'lead' ? h('div', {
                  className: 'ait-node-quickbar',
                  role: 'toolbar',
                  'aria-label': node.title || typeLabel(t, typeDef, node.type),
                  onPointerDown: (event) => event.stopPropagation(),
                },
                  h(Button, {
                    variant: 'ghost',
                    size: 'sm',
                    type: 'button',
                    title: tr(t, 'quickEdit', 'Edit'),
                    onClick: (event) => { event.stopPropagation(); setOpenId(node.id); },
                  }, renderIcon('edit', 13), h('span', null, tr(t, 'quickEdit', 'Edit'))),
                  canRunNode ? h(Button, {
                    variant: 'ghost',
                    size: 'sm',
                    type: 'button',
                    title: t('actGenerate'),
                    onClick: (event) => { event.stopPropagation(); regenerate(node.id); },
                  }, renderIcon('play', 13), h('span', null, t('actGenerate'))) : null,
                  node.type !== 'folder' ? h(Button, {
                    variant: 'ghost',
                    size: 'sm',
                    type: 'button',
                    title: t('actPreview'),
                    onClick: (event) => { event.stopPropagation(); previewPrompt(node.id); },
                  }, h('span', null, t('actPreview'))) : null,
                  h(Button, {
                    variant: 'ghost',
                    size: 'sm',
                    className: 'ait-danger',
                    type: 'button',
                    'aria-label': t('actDelete'),
                    title: t('actDelete'),
                    onClick: (event) => { event.stopPropagation(); deleteSingleNode(node.id); },
                  }, renderIcon('trash', 13)),
                ) : null;
                const cardActivity = activity[node.id] || (workers ? workers.map((worker) => activity[worker.id]).find(Boolean) : undefined);
                const isFocusMember = isFocusActive && activeFocus.activeNodeIds.has(node.id);
                const isFocusNeighbor = isFocusActive && !isFocusMember && Boolean(activeFocus.contextNodeIds?.has?.(node.id));
                const isFocusFading = isFocusActive && !isFocusMember && !isFocusNeighbor && transitionNodeSet.has(node.id);
                return h(NodeCard, {
                  key: node.id,
                  node: displayById.get(node.id) || node,
                  members,
                  workers,
                  leadSkills: node.type === 'lead' ? (leadSkillsById.get(node.id) || null) : null,
                  onOpenMember: stableHandlersRef.current.onOpenMember,
                  t,
                  selected: node.id === selectedId || picked.includes(node.id),
                  count: members ? members.length : 0,
                  progress,
                  upstream: Boolean(upstream),
                  typeLabel: typeLabel(t, typeDef, node.type),
                  appearance: typeDef?.appearance,
                  nodeTypes,
                  compact: isFocusActive && (isFocusMember || isFocusNeighbor) ? currentZoom < 0.24 : isCompact,
                  activity: cardActivity,
                  connected: isFocusActive
                    ? ((isFocusMember || isFocusNeighbor) && node.id !== selectedId)
                    : (hasWireSpotlight && connectedNodes.has(node.id) && node.id !== selectedId),
                  dimmed: isFocusActive
                    ? (!isFocusMember && !isFocusNeighbor)
                    : (dimUnrelatedCards && !connectedNodes.has(node.id) && node.id !== selectedId && node.id !== openId),
                  focusState: isFocusMember ? 'active' : (isFocusNeighbor ? 'context' : (isFocusFading ? 'fading' : '')),
                  quickBar,
                  onOpen: stableHandlersRef.current.onOpenSubagent,
                  onToggleFolder: stableHandlersRef.current.onToggleFolder,
                  onArrangeFolder: stableHandlersRef.current.onArrangeFolder,
                  onRetry: graphLocked ? null : stableHandlersRef.current.onRetry,
                });
              }),
            ),
            shownNodes.length === 0 ? h('div', { className: 'ait-empty-state' },
              h('div', { className: 'ait-empty-card', onPointerDown: (event) => event.stopPropagation() },
                h('div', { className: 'ait-empty-icon', 'aria-hidden': true }, h(PanelIcon, { size: 24 })),
                h('h3', { className: 'ait-empty-title' },
                  props.sessionRunning ? h('span', { className: 'ait-empty-building-dot', 'aria-hidden': true }) : null,
                  props.sessionRunning ? tr(t, 'rootBuildingTitle', 'Lead agent is planning the canvas…') : tr(t, 'emptyTitle', t('title')),
                ),
                h('p', { className: 'ait-empty-desc' },
                  props.sessionRunning ? tr(t, 'rootBuildingHint', 'Reading workspace inputs and assembling nodes and links automatically.') : tr(t, 'emptyHint', t('empty')),
                ),
                graphLocked ? null : h('div', { className: 'ait-empty-actions' },
                  h(Button, {
                    variant: 'primary',
                    size: 'sm',
                    type: 'button',
                    'aria-haspopup': 'menu',
                    onClick: openAddMenu,
                  }, renderIcon('plus', 14), h('span', null, t('add'))),
                  h(Button, {
                    variant: 'outline',
                    size: 'sm',
                    type: 'button',
                    disabled: uploading,
                    onClick: () => materialInputRef.current?.click(),
                  }, renderIcon('upload', 14), h('span', null, t(uploading ? 'materialsUploading' : 'addMaterials'))),
                ),
                h('div', { className: 'ait-empty-shortcuts' },
                  String(t('help') || '').split(/\s*·\s*/).filter(Boolean).map((item, index) => h('span', { key: index, className: 'ait-empty-shortcut-chip' }, item)),
                ),
              ),
            ) : null,
            focusAgentMode && activeFocus.activeNodeIds.size > 0 && !notice ? h('div', {
              className: `ait-focus-pill${focusSuspended ? ' is-suspended' : ' is-live'}`,
              role: 'status',
              onPointerDown: (event) => event.stopPropagation(),
            },
              h('span', { className: 'ait-focus-pill-dot', 'aria-hidden': true }),
              h('span', null, focusSuspended ? tr(t, 'focusAgentSuspended', 'Auto-follow paused') : tr(t, 'focusAgentTracking', 'Following execution')),
              h('span', { className: 'ait-focus-pill-meta' }, `${focusSelection.nodes.length}/${shownNodes.length} ${countUnit(t, shownNodes.length, 'nodeCountSingular', 'nodeCountUnit', 'node', 'nodes')} · ${focusSelection.edges.length} ${countUnit(t, focusSelection.edges.length, 'edgeCountSingular', 'edgeCountUnit', 'link', 'links')}`),
              h(Button, {
                className: 'ait-focus-pill-btn',
                variant: focusSuspended ? 'outline' : 'ghost',
                size: 'sm',
                type: 'button',
                onClick: toggleFocusAgentMode,
              }, focusSuspended ? tr(t, 'focusAgentResume', 'Re-lock focus') : tr(t, 'focusAgent', 'Agent focus')),
            ) : null,
            notice ? h('div', {
              className: 'ait-toast',
              role: 'status',
              onPointerDown: (event) => event.stopPropagation(),
            },
              h('span', { className: 'ait-toast-text' }, notice),
              h(Button, {
                className: 'ait-toast-close',
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                'aria-label': t('close'),
                title: t('close'),
                onClick: () => setNotice(''),
              }, Icons?.close ? h(Icons.close, { size: 14 }) : t('close')),
            ) : null,
            searchOpen ? h('div', {
              className: 'ait-search-mask',
              role: 'dialog',
              'aria-label': tr(t, 'searchNodes', 'Find node'),
              onPointerDown: (event) => { if (event.target === event.currentTarget) setSearchOpen(false); },
            },
              h('div', { className: 'ait-search-panel', onPointerDown: (event) => event.stopPropagation() },
                h('div', { className: 'ait-search-head' },
                  renderIcon('search', 15),
                  h('input', {
                    ref: searchInputRef,
                    className: 'ait-search-input',
                    type: 'text',
                    value: searchQuery,
                    placeholder: tr(t, 'searchPlaceholder', 'Search nodes by title, type, or role...'),
                    'aria-label': tr(t, 'searchNodes', 'Find node'),
                    onChange: (event) => { setSearchQuery(event.target.value); setSearchIndex(0); },
                    onKeyDown: (event) => {
                      if (event.key === 'Escape') { event.preventDefault(); setSearchOpen(false); return; }
                      if (event.key === 'ArrowDown') { event.preventDefault(); setSearchIndex((idx) => searchMatches.length ? (idx + 1) % searchMatches.length : 0); return; }
                      if (event.key === 'ArrowUp') { event.preventDefault(); setSearchIndex((idx) => searchMatches.length ? (idx - 1 + searchMatches.length) % searchMatches.length : 0); return; }
                      if (event.key === 'Enter' && searchMatches.length) {
                        event.preventDefault();
                        const hit = searchMatches[Math.min(searchIndex, searchMatches.length - 1)];
                        setSelectedId(hit.id);
                        setPicked([hit.id]);
                        focusNode(hit);
                        setSearchOpen(false);
                      }
                    },
                  }),
                  h('span', { className: 'ait-kbd' }, 'Esc'),
                ),
                h('div', { className: 'ait-search-list' },
                  searchMatches.length ? searchMatches.slice(0, 12).map((node, index) => {
                    const def = Array.isArray(meta?.nodeTypes) ? meta.nodeTypes.find((item) => item?.id === node.type) : null;
                    const kind = typeLabel(t, def, node.type);
                    return h('button', {
                      key: node.id,
                      type: 'button',
                      className: `ait-search-item${index === searchIndex ? ' is-active' : ''}`,
                      onMouseEnter: () => setSearchIndex(index),
                      onClick: () => {
                        setSelectedId(node.id);
                        setPicked([node.id]);
                        focusNode(node);
                        setSearchOpen(false);
                      },
                    },
                      h('span', { className: 'ait-kind', 'data-node-type': node.type }, kind),
                      h('span', { className: 'ait-search-item-title' }, node.title || kind),
                      node.status && node.status !== 'idle' ? h('span', { className: `ait-status ${node.status}` },
                        h('span', { className: 'ait-status-dot', 'aria-hidden': true }),
                        node.status === 'generating' ? t('statusGenerating') : node.status === 'done' ? t('statusDone') : node.status === 'skipped' ? t('statusSkipped') : node.status === 'error' ? t('needsReview') : node.status,
                      ) : null,
                    );
                  }) : h('p', { className: 'ait-search-empty' }, tr(t, 'searchEmpty', 'No matching nodes')),
                ),
              ),
            ) : null,
            h('div', { className: 'ait-map', onPointerDown: (event) => event.stopPropagation() },
              shownNodes.length > 0 ? h('div', { className: 'ait-map-caption' },
                h('span', null, isFocusActive
                  ? `${focusSelection.nodes.length}/${shownNodes.length} ${countUnit(t, shownNodes.length, 'nodeCountSingular', 'overviewNodes', 'node', 'nodes')} · ${focusSelection.edges.length} ${countUnit(t, focusSelection.edges.length, 'edgeCountSingular', 'overviewEdges', 'link', 'links')}`
                  : `${shownNodes.length} ${countUnit(t, shownNodes.length, 'nodeCountSingular', 'overviewNodes', 'node', 'nodes')} · ${resolvedEdges.length} ${countUnit(t, resolvedEdges.length, 'edgeCountSingular', 'overviewEdges', 'link', 'links')}`),
                h('span', null, isFocusActive ? tr(t, 'focusAgentSummary', 'Focus') : (isCompact ? tr(t, 'zoomCompactHint', 'Overview') : wireModeTitle)),
              ) : null,
              h(Overview, {
                canvasRef,
                hostSize: hostSizeRef.current,
                syncMaskRef: overviewSyncRef,
                nodes: shownNodes,
                edges: resolvedEdges.map((item) => ({ ...item.edge, from: item.from.id, to: item.to.id })),
                nodeTypes: meta?.nodeTypes,
                selectedId,
                focusNodeIds: isFocusActive ? activeFocus.activeNodeIds : null,
                focusEdgeIds: isFocusActive ? activeFocus.activeEdgeIds : null,
                contextNodeIds: isFocusActive ? activeFocus.contextNodeIds : null,
                contextEdgeIds: isFocusActive ? activeFocus.contextEdgeIds : null,
                view: viewRef.current,
                tick: viewTick,
                label: t('overview'),
                t,
                onJump: (next) => { suspendFocusOnUserCamera(); viewRef.current = next; applyView(next, { immediate: true }); markDirty(); },
              }),
              h('div', { className: 'ait-map-tools' },
                h(Button, {
                  className: focusAgentMode ? (focusSuspended ? 'is-suspended' : 'is-active') : '',
                  'data-focus-agent': focusAgentMode ? (focusSuspended ? 'suspended' : 'on') : 'off',
                  variant: 'outline',
                  size: 'sm',
                  type: 'button',
                  'aria-pressed': focusAgentMode && !focusSuspended,
                  'aria-label': focusAgentTitle,
                  title: focusAgentTitle,
                  onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); toggleFocusAgentMode(); },
                }, renderIcon('focusAgent', 15)),
                h(Button, {
                  className: wireMode === 'smoothstep' ? 'is-active' : '',
                  'data-wire-mode': wireMode,
                  variant: 'outline',
                  size: 'sm',
                  type: 'button',
                  'aria-pressed': wireMode === 'smoothstep',
                  'aria-label': wireModeTitle,
                  title: wireModeTitle,
                  onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); cycleWireMode(); },
                }, renderIcon('route', 15)),
                h('span', { className: 'ait-hud-sep', 'aria-hidden': true }),
                h(Button, { variant: 'outline', size: 'sm', type: 'button', 'aria-label': t('fit'), title: `${t('fit')} (F)`, onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); fit(); } }, renderIcon('locate', 15)),
                h(Button, { variant: 'outline', size: 'sm', type: 'button', 'aria-label': t('zoomOut'), title: t('zoomOut'), onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); zoomBy(1 / 1.2); } }, renderIcon('minus', 15)),
                h(Button, {
                  className: 'ait-zoom-readout',
                  variant: 'ghost',
                  size: 'sm',
                  type: 'button',
                  'aria-label': tr(t, 'zoomReset', 'Reset zoom'),
                  title: tr(t, 'zoomReset', 'Reset zoom'),
                  onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); resetZoom(); },
                }, h('span', { ref: zoomReadoutRef }, zoomPercent)),
                h(Button, { variant: 'outline', size: 'sm', type: 'button', 'aria-label': t('zoomIn'), title: t('zoomIn'), onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); zoomBy(1.2); } }, renderIcon('plus', 15)),
              ),
            ),
            picked.length > 1 ? h('div', {
              className: 'ait-selection-pill',
              role: 'region',
              'aria-label': `${picked.length} ${tr(t, 'selectedNodes', 'selected')}`,
              onPointerDown: (event) => event.stopPropagation(),
            },
              h('span', { className: 'ait-selection-count' }, `${picked.length} ${tr(t, 'selectedNodes', 'selected')}`),
              h(Button, {
                variant: 'ghost',
                size: 'sm',
                type: 'button',
                onClick: () => { setPicked([]); setSelectedId(''); setOpenId(''); },
              }, tr(t, 'clearSelection', t('cancel'))),
              graphLocked ? null : h(Button, {
                variant: 'ghost',
                size: 'sm',
                className: 'ait-danger',
                type: 'button',
                onClick: deletePickedNodes,
              }, renderIcon('trash', 14), h('span', null, tr(t, 'deleteSelected', t('actDelete')))),
            ) : null,
            selected ? h(Inspector, {
              readOnly: graphLocked,
              t, node: selected, nodes: project.nodes, models, defaultModel, preview: preview?.nodeId === selected.id ? preview.prompt || '' : '', nodeTypes: meta?.nodeTypes, agentRoles: meta?.agentRoles, agentRoleDefinitions: meta?.extensions?.agentRoles,
              onChange: (patch) => updateProject((current) => ({ ...current, nodes: current.nodes.map((node) => node.id === selected.id ? { ...node, ...patch } : node) })),
              onClose: () => { setOpenId(''); setSelectedId(''); },
              onDelete: () => deleteSingleNode(selected.id),
              onGenerate: () => regenerate(selected.id),
              onRetry: () => retryNode(selected.id),
              onPreview: () => previewPrompt(selected.id),
              onDiscuss: (node) => { setSelectedId(node.id); setDiscussOpen(true); },
              onReserved: async (kind) => {
                const result = await rpc('runReserved', { kind, projectId: project.id, nodeId: selected.id });
                show(result.message || explain(t, result.error, result.detail));
              },
            }) : null,
            !selected && selectedWire ? h(EdgeInspector, {
              t,
              edge: selectedWire,
              edgeTypes: project?.edgeTypes || [],
              loop: Boolean(project?.workflow?.enabled && project.workflow.mode === 'loop'),
              onChange: (patch) => updateProject((current) => {
                if (patch.role && current.edges.some((edge) => edge.id !== selectedWire.id && edge.from === selectedWire.from && edge.to === selectedWire.to && (edge.role === 'feedback') === (patch.role === 'feedback'))) return current;
                if (wouldCreateCycle(current.edges.filter((edge) => edge.id !== selectedWire.id), selectedWire.from, selectedWire.to, patch.role || selectedWire.role)) { show(t('cycle')); return current; }
                return { ...current, edges: current.edges.map((edge) => edge.id === selectedWire.id ? { ...edge, ...patch } : edge) };
              }),
              onDelete: graphLocked ? undefined : () => {
                updateProject((current) => ({ ...current, edges: current.edges.filter((edge) => edge.id !== selectedWire.id) }));
                setSelectedEdge('');
              },
              onClose: () => setSelectedEdge(''),
            }) : null,
            h(Button, {
              className: `ait-fullscreen${selected || selectedWire ? ' with-inspector' : ''}`,
              variant: 'outline',
              size: 'sm',
              type: 'button',
              'aria-label': t('fullscreen'),
              'aria-pressed': focused,
              title: t('fullscreen'),
              onPointerDown: (event) => { event.stopPropagation(); event.preventDefault(); toggleFocus(); },
            }, focused && Icons?.exitFullscreen ? h(Icons.exitFullscreen, { size: 16 }) : renderIcon('fullscreen', 16)),
            preview ? h(PreviewDialog, {
              t,
              preview,
              onClose: () => setPreview(null),
              onOpen: (sessionId) => {
                const parentId = preview?.parentId || project?.executionSessionId || props.sessionId;
                if (!sessionId || !parentId || sessionId === parentId) return;
                props.onOpenSubagent?.(sessionId, parentId);
              },
            }) : null,
          ),
        ),
        projectsOpen ? h(ProjectsDialog, {
          t,
          projects: meta?.projects || [],
          activeId: project?.id,
          onClose: () => setProjectsOpen(false),
          onOpen: async (id) => applyCanvasState(await rpc('setActive', { projectId: id })),
          onRename: async (id, title) => applyCanvasState(await rpc('renameProject', { projectId: id, title })),
          onDelete: async (id) => applyCanvasState(await rpc('deleteProject', { projectId: id })),
          onCreate: async () => applyCanvasState(await rpc('createProject', { title: t('untitled') })),
        }) : null,
        runOpen ? h(RunDialog, { key: project.id, t, project, request: rpc, onStatus: acceptRunState, onClose: () => setRunOpen(false) }) : null,
        project?.blockingAlert?.id && project.blockingAlert.id !== dismissedAlertId && !settingsOpen && typeof BlockingAlertDialog === 'function' ? h(BlockingAlertDialog, {
          t,
          alert: project.blockingAlert,
          hasSettings: typeof globalThis.__aiTheaterParts?.settings?.CanvasSettings === 'function',
          onDismiss: () => setDismissedAlertId(project.blockingAlert.id),
          onOpenSettings: () => {
            setDismissedAlertId(project.blockingAlert.id);
            setSettingsOpen(true);
          },
          onLocate: (nodeId) => {
            setDismissedAlertId(project.blockingAlert.id);
            const hit = nodesById.get(nodeId);
            if (!hit) return;
            setSelectedId(hit.id);
            setOpenId(hit.id);
            setPicked([hit.id]);
            focusNode(hit);
          },
          onResume: async () => {
            const alert = project.blockingAlert;
            try {
              const result = await rpc('dismissAlert', { projectId: project.id, alertId: alert.id, resume: true, retryNode: Boolean(alert.nodeId) });
              if (result?.ok === false) { show(explain(t, result.error, result.detail)); return; }
              setDismissedAlertId('');
              if (result?.project) acceptRemote(result.project);
              else {
                const state = await rpc('state');
                if (state?.project) acceptRemote(state.project);
                if (state?.revision) revisionRef.current = state.revision;
              }
              if (result?.revision) revisionRef.current = result.revision;
            } catch (error) {
              show(explain(t, error.message, error.detail));
            }
          },
        }) : null,
        settingsOpen && typeof globalThis.__aiTheaterParts?.settings?.CanvasSettings === 'function' && typeof Modal === 'function' ? h(Modal, {
          contentClassName: 'ait-native-modal-content',
          open: true,
          title: t('settings'),
          closeLabel: t('actClose'),
          onClose: async () => {
            setSettingsOpen(false);
            try {
              const state = await rpc('state');
              if (state?.project && state.project.id === projectRef.current?.id) acceptRemote(state.project);
              if (state?.revision) revisionRef.current = state.revision;
            } catch {}
          },
          className: 'ait-native-modal ait-settings-modal',
        }, h(globalThis.__aiTheaterParts.settings.CanvasSettings, {
          t,
          useSessions: props.useSessions,
          close: async () => {
            setSettingsOpen(false);
            try {
              const state = await rpc('state');
              if (state?.project && state.project.id === projectRef.current?.id) acceptRemote(state.project);
              if (state?.revision) revisionRef.current = state.revision;
            } catch {}
          },
        })) : null,
        menu ? (() => {
          const isProjectMenu = menu.kind === 'project';
          const popWidth = isProjectMenu ? 276 : 316;
          const popHeight = isProjectMenu ? 320 : 448;
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
          const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
          const popLeft = Math.max(12, Math.min(menu.x, vw - popWidth - 12));
          const popTop = Math.max(12, Math.min(menu.y, vh - popHeight - 12));
          const selectProjectAction = async (id) => {
            setMenu(null);
            try {
              if (id === 'manage') { setProjectsOpen(true); return; }
              if (id === 'export-gd') { await exportWorkflowFile('graphdown'); return; }
              if (id === 'export-py') { await exportWorkflowFile('python'); return; }
              if (id === 'import-wf') { workflowInputRef.current?.click(); return; }
              await flushSave(epochRef.current);
              if (dirtyRef.current) return;
              applyCanvasState(await rpc(id === 'new' ? 'createProject' : 'setActive', id === 'new' ? { title: t('untitled') } : { projectId: id }));
            } catch (error) { show(explain(t, error.message, error.detail)); }
          };
          const rawTypes = Array.isArray(meta?.nodeTypes) && meta.nodeTypes.length
            ? meta.nodeTypes.filter((item) => item.addable)
            : ADD_TYPES.map((type) => ({ id: type, addable: true }));
          const q = menuQuery.trim().toLowerCase();
          const addEntries = isProjectMenu ? [] : rawTypes.map((def) => {
            const preset = MENU_TYPE_META[def.id];
            const label = typeLabel(t, def, def.id);
            const desc = preset
              ? tr(t, preset.descKey, '')
              : (def.description || def.appearance?.mark || def.group || '');
            const cat = preset
              ? preset.cat
              : (def.group === 'agent' ? 'agent' : def.group === 'media' ? 'media' : def.group === 'skill' ? 'skill' : def.group === 'team' ? 'team' : 'config');
            const icon = preset
              ? preset.icon
              : (def.group === 'agent' ? 'bot' : def.group === 'media' ? 'film' : def.group === 'skill' ? 'wand' : 'tag');
            const accent = validHex(def.appearance?.accent);
            return {
              id: def.id,
              label,
              desc,
              mark: def.appearance?.mark || '',
              group: preset ? preset.group : 'custom',
              cat,
              icon,
              accent,
            };
          }).filter((item) => !q
            || item.label.toLowerCase().includes(q)
            || item.id.toLowerCase().includes(q)
            || item.desc.toLowerCase().includes(q)
            || item.mark.toLowerCase().includes(q));
          const groupedAdd = [];
          let flatCursor = 0;
          for (const grp of MENU_GROUP_ORDER) {
            const items = addEntries.filter((item) => item.group === grp.id);
            if (!items.length) continue;
            groupedAdd.push({
              id: grp.id,
              label: tr(t, grp.key, grp.fallback),
              items: items.map((item) => ({ ...item, flatIndex: flatCursor++ })),
            });
          }
          const orderedAdd = groupedAdd.flatMap((grp) => grp.items);
          const activeIndex = orderedAdd.length ? Math.min(menuIndex, orderedAdd.length - 1) : 0;
          const popover = h('div', {
            className: `ait-popover${isProjectMenu ? ' is-project' : ''}`,
            role: 'menu',
            'aria-label': isProjectMenu ? tr(t, 'menuProjectsTitle', t('projects')) : t('add'),
            style: { left: popLeft, top: popTop },
            onPointerDown: (event) => event.stopPropagation(),
          },
            isProjectMenu ? h(React.Fragment, null,
              h('div', { className: 'ait-pop-body' },
                h('div', { className: 'ait-pop-group' },
                  h('div', { className: 'ait-pop-group-label' }, tr(t, 'menuProjectsTitle', t('projects'))),
                  (meta?.projects || []).map((item) => {
                    const current = item.id === project?.id;
                    return h('button', {
                      key: item.id,
                      type: 'button',
                      role: 'menuitem',
                      className: `ait-pop-item${current ? ' is-current' : ''}`,
                      onClick: () => selectProjectAction(item.id),
                    },
                      h('span', { className: 'ait-pop-icon', 'data-cat': current ? 'lead' : 'config', 'aria-hidden': true }, renderIcon('layers', 14)),
                      h('span', { className: 'ait-pop-meta' },
                        h('span', { className: 'ait-pop-title' }, displayProjectTitle(t, item.title)),
                      ),
                      current ? h('span', { className: 'ait-pop-check', 'aria-hidden': true }, renderIcon('check', 14)) : null,
                    );
                  }),
                ),
              ),
              h('div', { className: 'ait-pop-foot' },
                h(Button, { variant: 'outline', size: 'sm', type: 'button', onClick: () => selectProjectAction('new') },
                  renderIcon('plus', 13), h('span', null, t('newProject'))),
                h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: () => selectProjectAction('manage') },
                  renderIcon('layers', 13), h('span', null, t('projectsPage'))),
                h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: () => selectProjectAction('export-gd') },
                  h('span', null, tr(t, 'exportGraphdown', 'Export Graphdown'))),
                h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: () => selectProjectAction('export-py') },
                  h('span', null, tr(t, 'exportPython', 'Export Python'))),
                h(Button, { variant: 'ghost', size: 'sm', type: 'button', onClick: () => selectProjectAction('import-wf') },
                  renderIcon('upload', 13), h('span', null, tr(t, 'importWorkflow', 'Import workflow'))),
              ),
            ) : h(React.Fragment, null,
              menu.connectFrom ? h('div', { className: 'ait-pop-banner' },
                renderIcon('gitBranch', 13),
                h('span', null, tr(t, 'menuConnectHint', 'Create & auto-connect')),
              ) : null,
              h('div', { className: 'ait-pop-search' },
                renderIcon('search', 14),
                h('input', {
                  ref: menuInputRef,
                  type: 'text',
                  value: menuQuery,
                  placeholder: tr(t, 'menuFilterPlaceholder', 'Filter node types...'),
                  'aria-label': tr(t, 'menuFilterPlaceholder', 'Filter node types...'),
                  onChange: (event) => { setMenuQuery(event.target.value); setMenuIndex(0); },
                  onKeyDown: (event) => {
                    if (event.key === 'Escape') { event.preventDefault(); setMenu(null); return; }
                    if (event.key === 'ArrowDown' && orderedAdd.length) { event.preventDefault(); setMenuIndex((idx) => (idx + 1) % orderedAdd.length); return; }
                    if (event.key === 'ArrowUp' && orderedAdd.length) { event.preventDefault(); setMenuIndex((idx) => (idx - 1 + orderedAdd.length) % orderedAdd.length); return; }
                    if (event.key === 'Enter' && orderedAdd.length) {
                      event.preventDefault();
                      const chosen = orderedAdd[activeIndex];
                      if (chosen) addNode(chosen.id, menu.world, menu.connectFrom || null);
                    }
                  },
                }),
                h('span', { className: 'ait-kbd' }, 'Esc'),
              ),
              h('div', { className: 'ait-pop-body' },
                groupedAdd.length ? groupedAdd.map((grp) => h('div', { key: grp.id, className: 'ait-pop-group' },
                  h('div', { className: 'ait-pop-group-label' }, grp.label),
                  grp.items.map((item) => h('button', {
                    key: item.id,
                    type: 'button',
                    role: 'menuitem',
                    className: `ait-pop-item${item.flatIndex === activeIndex ? ' is-active' : ''}`,
                    onMouseEnter: () => setMenuIndex(item.flatIndex),
                    onClick: () => addNode(item.id, menu.world, menu.connectFrom || null),
                  },
                    h('span', {
                      className: 'ait-pop-icon',
                      'data-cat': item.cat,
                      style: item.accent ? { color: item.accent, background: `${item.accent}1a` } : undefined,
                      'aria-hidden': true,
                    }, renderIcon(item.icon, 14)),
                    h('span', { className: 'ait-pop-meta' },
                      h('span', { className: 'ait-pop-title-row' },
                        h('span', { className: 'ait-pop-title' }, item.label),
                        item.mark ? h('span', { className: 'ait-pop-mark' }, item.mark) : null,
                      ),
                      item.desc ? h('span', { className: 'ait-pop-desc' }, item.desc) : null,
                    ),
                  )),
                )) : h('p', { className: 'ait-search-empty' }, tr(t, 'searchEmpty', 'No matching nodes')),
              ),
            ),
          );
          return ReactDOM?.createPortal && typeof document !== 'undefined' && document.body
            ? ReactDOM.createPortal(popover, document.body)
            : popover;
        })() : null,
        discussOpen ? h(DiscussDialog, {
          t, hasSelection: Boolean(selectedId),
          onClose: () => setDiscussOpen(false),
          onSend: async ({ note, includeUpstream }) => {
            const ids = selectedId ? [selectedId] : project.nodes.map((node) => node.id);
            if (!ids.length) { show(t('selectNode')); return; }
            await flushSave(epochRef.current);
            if (dirtyRef.current) return;
            const result = await rpc('discuss', { projectId: project.id, nodeIds: ids, note, includeUpstream });
            if (result.ok === false) { show(explain(t, result.error, result.detail)); return; }
            show(t('sent'));
            setDiscussOpen(false);
            applyCanvasState(result);
          },
        }) : null,
      );
    }

    return { TheaterPage };
  },
});
