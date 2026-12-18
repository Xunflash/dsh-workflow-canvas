window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.canvas.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { assets } = globalThis.__aiTheaterParts;
    const { TYPE_KEYS, NODE_WIDTH, NODE_HEIGHT, NODE_GAP, ERRORS } = assets;
    let idSequence = 0;

    function createId() {
      const crypto = globalThis.crypto;
      if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();

      if (typeof crypto?.getRandomValues === 'function') {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      }

      return `local-${Date.now().toString(36)}-${(++idSequence).toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }

    function explain(t, error, detail) {
      const known = ERRORS[error] ? t(ERRORS[error]) : '';
      if (known && detail && detail !== error) return `${known} ${detail}`;
      return known || detail || error || '';
    }

    function mainSessionId(snapshot) {
      const main = Object.values(snapshot?.byId || {}).filter((session) => session.retainedBy?.mainView > 0);
      return main.length === 1 ? main[0].id : '';
    }

    function canvasBinding(snapshot, sessionId) {
      const id = sessionId || mainSessionId(snapshot);
      const row = snapshot?.byId?.[id];
      const cwd = row?.projectionValues?.workingDirectory || snapshot?.projectionsBySession?.[id]?.values?.workingDirectory || row?.cwd || '';
      return { sessionId: id, key: JSON.stringify([id, cwd]) };
    }

    async function rpc(method, params, signal) {
      signal?.throwIfAborted();
      if (!params?.sessionId && !['models', 'settings'].includes(method)) throw new Error('no-session');
      const response = await fetch('/ai-theater/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params: params || {} }),
        signal,
      });
      const json = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !json) {
        const error = new Error(json?.error || 'loadFailed');
        error.detail = json?.detail || '';
        error.code = json?.error;
        throw error;
      }
      return json;
    }

    async function uploadMedia(file, signal, projectId = '', sessionId = '') {
      signal?.throwIfAborted();
      if (!sessionId) throw new Error('no-session');
      if (!file?.size || file.size > 80 * 1024 * 1024) throw new Error('materialUploadSize');
      const response = await fetch(`/ai-theater/upload?sessionId=${encodeURIComponent(sessionId)}${projectId ? `&projectId=${encodeURIComponent(projectId)}&name=${encodeURIComponent(file.name)}` : ''}`, {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file, signal,
      });
      const result = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !result?.ok || !result.media?.id) throw new Error(result?.error === 'media-size-limit' ? 'materialUploadSize' : result?.error || 'materialUploadFailed');
      if (projectId) return result;
      return { id: result.media.id, kind: result.media.kind, name: file.name };
    }

    function createSessionClient(sessionId) {
      const controller = new AbortController();
      return {
        rpc: (method, params) => rpc(method, { ...params, sessionId }, controller.signal),
        uploadMedia: (file, signal, projectId) => uploadMedia(file, signal ? AbortSignal.any([controller.signal, signal]) : controller.signal, projectId, sessionId),
        dispose: () => controller.abort(),
      };
    }

    function contextDefaults(value) {
      const input = value && typeof value === 'object' ? value : {};
      return {
        ...input,
        mode: ['linked', 'explicit', 'none'].includes(input.mode) ? input.mode : 'linked',
        nodeIds: Array.isArray(input.nodeIds) ? input.nodeIds.filter((item) => typeof item === 'string') : [],
        excludeNodeIds: Array.isArray(input.excludeNodeIds) ? input.excludeNodeIds.filter((item) => typeof item === 'string') : [],
        session: input.session === 'reuse' ? 'reuse' : 'fresh',
        includeTarget: input.includeTarget === true,
        includeSkills: input.includeSkills !== false,
        includeTeam: input.includeTeam !== false,
        maxChars: Number.isFinite(Number(input.maxChars)) ? Math.min(200000, Math.max(512, Math.floor(Number(input.maxChars)))) : 64000,
        maxSourceChars: Number.isFinite(Number(input.maxSourceChars)) ? Math.min(200000, Math.max(512, Math.floor(Number(input.maxSourceChars)))) : 64000,
      };
    }

    function typeLabel(t, definition, type) {
      if (definition?.label) return definition.label;
      const key = definition?.labelKey || TYPE_KEYS[type];
      return key ? t(key) : type;
    }

    function roleOptions(t, registered, current) {
      const labels = { writer: 'roleWriter', planner: 'rolePlanner', reviewer: 'roleReviewer', runner: 'roleRunner', developer: 'roleDeveloper' };
      const roles = Array.isArray(registered) && registered.length ? registered : Object.keys(labels);
      return [...new Set([...roles, current || 'writer'])].map((role) => ({ value: role, label: labels[role] ? t(labels[role]) : role }));
    }

    function blankNode(type, x, y, definition) {
      const node = {
        id: createId(),
        type,
        x, y,
        title: '',
        body: '',
        prompt: '',
        provider: '',
        model: '',
        thinking: '',
        useUpstream: true,
        status: 'idle',
        error: '',
        media: null,
        images: [],
        lastRequest: null,
        folderId: '',
        collapsed: false,
        collaboration: { teamEnabled: type === 'team', teamNote: '', skillNames: [], skillNote: '' },
        role: type === 'agent' ? 'writer' : '',
        checks: [],
        context: contextDefaults(),
      };
      const defaults = definition?.defaults || {};
      return {
        ...node,
        ...defaults,
        id: node.id,
        type,
        x,
        y,
        data: JSON.parse(JSON.stringify(defaults.data || {})),
        output: {},
        context: contextDefaults(defaults.context),
        status: 'idle',
        error: '',
        media: null,
        images: [],
        slots: [],
        paused: false,
        frozen: false,
        attempts: 0,
        runs: [],
        poster: null,
        lastRequest: null,
        inputHash: '',
        review: '',
        channel: [],
        liveSessionId: '',
      };
    }

    function reaches(edges, start, target) {
      const seen = new Set();
      const queue = [start];
      while (queue.length) {
        const id = queue.pop();
        if (id === target) return true;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        for (const edge of edges) if (edge.from === id) queue.push(edge.to);
      }
      return false;
    }

    function defaultEdgeRole(from, to) {
      if (from?.type === 'skill') return 'skill';
      return from?.type === 'agent' && to && !['agent', 'lead', 'skill', 'team', 'folder'].includes(to.type) ? 'target' : 'source';
    }

    function wouldCreateCycle(edges, from, to, role) {
      return !['target', 'feedback'].includes(role) && reaches(edges.filter((edge) => !['target', 'feedback'].includes(edge.role)), to, from);
    }

    function nodeSize(node, nodeTypes) {
      if (wideVideoCard(node, nodeTypes)) return { width: 340, height: 288 };
      if (node?.type === 'skill') return { width: NODE_WIDTH, height: 64 };
      if (node?.type === 'lead') return { width: NODE_WIDTH, height: 112 };
      if (node?.type === 'folder') return { width: NODE_WIDTH, height: 148 };
      if (node?.type === 'team') return { width: NODE_WIDTH, height: 176 };
      if (node?.media || (Array.isArray(node?.images) && node.images.length)) return { width: NODE_WIDTH, height: 264 };
      if (node?.type === 'record') return { width: NODE_WIDTH, height: 172 };
      const hasDeclared = Boolean(Array.isArray(nodeTypes) && nodeTypes.find((item) => item?.id === node?.type)?.card);
      if (hasDeclared || node?.type === 'agent') {
        return { width: NODE_WIDTH, height: 252 };
      }
      return { width: NODE_WIDTH, height: 216 };
    }

    function laneOrder(node) {
      if (node.type === 'lead') return 0;
      if (node.type === 'team') return 3;
      if (node.type === 'skill') return 4;
      if (node.type === 'agent') return 2;
      return 1;
    }

    function columnWidth(items, sizeOf) {
      return Math.max(...items.map((node) => sizeOf(node).width));
    }

    function columnGap(items, next, edges) {
      if (!next) return 120;
      const targets = new Set(next.map((node) => node.id));
      const sources = new Set(items.map((node) => node.id));
      const forward = edges.filter((edge) => edge.role !== 'feedback' && sources.has(edge.from) && targets.has(edge.to));
      return forward.length > 0 && forward.every((edge) => edge.role === 'target') ? 72 : 120;
    }

    function stackedHeight(items, sizeOf) {
      let height = 0;
      for (const node of items) height += sizeOf(node).height + 48;
      return items.length ? height - 48 : 0;
    }

    function primaryFolder(items) {
      const counts = new Map();
      for (const node of items) {
        const id = String(node.folderId || '');
        counts.set(id, (counts.get(id) || 0) + 1);
      }
      let best = '';
      let bestCount = -1;
      for (const [id, count] of counts) {
        if (count > bestCount || (count === bestCount && id < best)) {
          best = id;
          bestCount = count;
        }
      }
      return best;
    }

    function hasTargetEdgeBetween(left, right, edges) {
      if (!left?.length || !right?.length || !Array.isArray(edges) || !edges.length) return false;
      const sources = new Set(left.map((node) => node.id));
      const targets = new Set(right.map((node) => node.id));
      return edges.some((edge) => edge.role === 'target' && sources.has(edge.from) && targets.has(edge.to));
    }

    function groupTargetUnits(columns, edges) {
      const units = [];
      for (const column of columns) {
        const last = units.at(-1);
        if (last && hasTargetEdgeBetween(last.at(-1), column, edges)) last.push(column);
        else units.push([column]);
      }
      return units;
    }

    function splitUnits(columns, edges, maximum) {
      if (columns.length <= maximum) return [columns];
      const units = groupTargetUnits(columns, edges);
      const parts = Math.ceil(columns.length / maximum);
      const target = Math.ceil(columns.length / parts);
      const chunks = [];
      let current = [];
      for (let index = 0; index < units.length; index += 1) {
        const unit = units[index];
        const remaining = units.slice(index).reduce((sum, item) => sum + item.length, 0);
        const exceedsMax = current.length > 0 && current.length + unit.length > maximum;
        const exceedsTarget = current.length > 0 && current.length + unit.length > target && remaining > maximum - current.length;
        if (exceedsMax || (exceedsTarget && Math.abs(current.length - target) <= Math.abs(current.length + unit.length - target))) {
          chunks.push(current);
          current = [];
        }
        current.push(...unit);
      }
      if (current.length) chunks.push(current);
      return chunks;
    }

    function targetBandColumns(ordered) {
      if (ordered.length <= 14) return 6;
      return Math.min(10, Math.max(6, Math.ceil(Math.sqrt(ordered.length * 2.5))));
    }

    function bandColumns(ordered, edges = [], maximum = targetBandColumns(ordered)) {
      const groups = [];
      for (const column of ordered) {
        const folder = primaryFolder(column);
        const last = groups.at(-1);
        if (last && (last.folder === folder || hasTargetEdgeBetween(last.columns.at(-1), column, edges))) last.columns.push(column);
        else groups.push({ folder, columns: [column] });
      }
      const bands = [];
      let current = [];
      for (const group of groups) {
        for (const chunk of splitUnits(group.columns, edges, maximum)) {
          if (current.length && current.length + chunk.length > maximum) {
            bands.push(current);
            current = [];
          }
          current.push(...chunk);
        }
      }
      if (current.length) bands.push(current);
      return bands;
    }

    function shouldWrapBands(ordered, folders, edges, sizeOf) {
      if (ordered.length < 8) return false;
      let spanX = 0;
      let content = 0;
      for (let index = 0; index < ordered.length; index += 1) {
        spanX += columnWidth(ordered[index], sizeOf);
        if (index + 1 < ordered.length) spanX += columnGap(ordered[index], ordered[index + 1], edges);
        content = Math.max(content, stackedHeight(ordered[index], sizeOf));
      }
      const top = folders.length ? 276 : 80;
      return spanX / Math.max(1, top + content - 80) > 3;
    }

    function pairCrossings(a, b, neighbours, positions) {
      const aSlots = [...neighbours.get(a.id)].map((id) => positions.get(id)).filter(Number.isFinite);
      const bSlots = [...neighbours.get(b.id)].map((id) => positions.get(id)).filter(Number.isFinite);
      let count = 0;
      for (const x of aSlots) for (const y of bSlots) if (x > y) count += 1;
      return count;
    }

    function reduceColumnCrossings(ordered, primaryParents, primaryChildren, parents, children, compare) {
      const positions = new Map();
      const remember = () => ordered.forEach((items) => items.forEach((node, index) => positions.set(node.id, index)));
      remember();
      for (let sweep = 0; sweep < 10; sweep += 1) {
        const backward = sweep % 2 === 1;
        const primary = backward ? primaryChildren : primaryParents;
        const fallback = backward ? children : parents;
        const traversal = backward ? [...ordered].reverse() : ordered;
        for (const items of traversal) {
          if (items.length < 2) continue;
          const center = (node) => {
            const direct = [...primary.get(node.id)].map((id) => positions.get(id)).filter(Number.isFinite);
            if (direct.length) return direct.reduce((sum, slot) => sum + slot, 0) / direct.length;
            const any = [...fallback.get(node.id)].map((id) => positions.get(id)).filter(Number.isFinite);
            if (any.length) return any.reduce((sum, slot) => sum + slot, 0) / any.length;
            return positions.get(node.id) + 0.25;
          };
          items.sort((left, right) => String(left.folderId || '').localeCompare(String(right.folderId || ''))
            || Number(left.type === 'skill') - Number(right.type === 'skill')
            || center(left) - center(right)
            || compare(left, right));
          for (let i = 0; i < items.length - 1; i += 1) {
            const left = items[i];
            const right = items[i + 1];
            if (String(left.folderId || '') !== String(right.folderId || '') || (left.type === 'skill') !== (right.type === 'skill')) continue;
            const before = pairCrossings(left, right, primary, positions);
            const after = pairCrossings(right, left, primary, positions);
            if (after < before) {
              items[i] = right;
              items[i + 1] = left;
            }
          }
          remember();
        }
      }
    }

    function centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf) {
      for (let column = columns.length - 2; column >= 0; column -= 1) {
        const items = columns[column];
        for (let index = items.length - 1; index >= 0; index -= 1) {
          const node = items[index];
          if (node.type === 'skill') continue;
          const primaryKids = [...primaryChildren.get(node.id)].map((id) => byId.get(id)).filter((child) => child && bandIds.has(child.id));
          const kids = primaryKids.length ? primaryKids : [...children.get(node.id)].map((id) => byId.get(id)).filter((child) => child && bandIds.has(child.id));
          if (!kids.length) continue;
          if (kids.length === 1 && primaryParents.get(kids[0].id)?.size > 1 && primaryParents.get(node.id)?.size > 0) continue;
          const height = sizeOf(node).height;
          const minChild = Math.min(...kids.map((child) => child.y));
          const maxChild = Math.max(...kids.map((child) => child.y + sizeOf(child).height));
          const desired = Math.round((minChild + maxChild) / 2 - height / 2);
          const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY;
          const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity;
          if (desired >= lower && desired <= upper) node.y = desired;
          else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper);
          else if (desired < lower && lower <= upper) node.y = lower;
        }
      }
    }

    function centerColumnForward(columns, originY, bandIds, primaryParents, parents, byId, sizeOf) {
      for (let column = 1; column < columns.length; column += 1) {
        const items = columns[column];
        for (let index = 0; index < items.length; index += 1) {
          const node = items[index];
          if (node.type === 'skill') continue;
          const primarySrc = [...primaryParents.get(node.id)].map((id) => byId.get(id)).filter((src) => src && bandIds.has(src.id));
          const srcs = primarySrc.length ? primarySrc : [...parents.get(node.id)].map((id) => byId.get(id)).filter((src) => src && bandIds.has(src.id));
          if (!srcs.length) continue;
          const height = sizeOf(node).height;
          const minSrc = Math.min(...srcs.map((src) => src.y));
          const maxSrc = Math.max(...srcs.map((src) => src.y + sizeOf(src).height));
          const desired = Math.round((minSrc + maxSrc) / 2 - height / 2);
          const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY;
          const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity;
          if (desired >= lower && desired <= upper) node.y = desired;
          else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper);
          else if (desired < lower && lower <= upper) node.y = lower;
        }
      }
    }

    function alignTargetPairs(columns, originY, bandIds, edges, byId, sizeOf) {
      const writerOf = new Map();
      for (const edge of edges) {
        if (edge.role === 'target' && bandIds.has(edge.from) && bandIds.has(edge.to) && !writerOf.has(edge.to)) {
          writerOf.set(edge.to, edge.from);
        }
      }
      for (let column = 1; column < columns.length; column += 1) {
        const items = columns[column];
        for (let index = 0; index < items.length; index += 1) {
          const node = items[index];
          const writerId = writerOf.get(node.id);
          const writer = writerId ? byId.get(writerId) : null;
          if (!writer) continue;
          const height = sizeOf(node).height;
          const desired = Math.round(writer.y + sizeOf(writer).height / 2 - height / 2);
          const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY;
          const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity;
          if (desired >= lower && desired <= upper) node.y = desired;
          else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper);
          else if (desired < lower && lower <= upper) node.y = lower;
        }
      }
    }

    function placeBand(columns, originX, originY, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf) {
      const bandIds = new Set(columns.flat().map((node) => node.id));
      let left = originX;
      const placedIds = new Set();
      for (let column = 0; column < columns.length; column += 1) {
        const items = columns[column];
        let top = originY;
        for (const node of items) {
          const primarySrc = [...primaryParents.get(node.id)].filter((id) => bandIds.has(id) && placedIds.has(id)).map((id) => byId.get(id));
          const sources = primarySrc.length
            ? primarySrc
            : [...parents.get(node.id)].filter((id) => bandIds.has(id) && placedIds.has(id)).map((id) => byId.get(id));
          const height = sizeOf(node).height;
          const center = sources.length
            ? sources.reduce((sum, source) => sum + source.y + sizeOf(source).height / 2, 0) / sources.length - height / 2
            : top;
          node.x = Math.round(left);
          node.y = Math.round(Math.max(top, center));
          top = node.y + height + 48;
          placedIds.add(node.id);
        }
        left += columnWidth(items, sizeOf) + columnGap(items, columns[column + 1], edges);
      }
      centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf);
      centerColumnForward(columns, originY, bandIds, primaryParents, parents, byId, sizeOf);
      centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf);
      alignTargetPairs(columns, originY, bandIds, edges, byId, sizeOf);
      let minY = Infinity;
      for (const items of columns) for (const node of items) minY = Math.min(minY, node.y);
      if (Number.isFinite(minY) && minY > originY) {
        const shift = minY - originY;
        for (const items of columns) for (const node of items) node.y -= shift;
      }
      let bottom = originY;
      for (const items of columns) for (const node of items) bottom = Math.max(bottom, node.y + sizeOf(node).height);
      return bottom;
    }

    function folderGridHeight(count, sizeOf, maxPerRow = 6) {
      if (!count) return 0;
      const rows = Math.ceil(count / maxPerRow);
      const height = sizeOf({ type: 'folder' }).height;
      return rows * height + (rows - 1) * 36;
    }

    function placeFolderRow(folders, members, sizeOf, folderY, maxPerRow = 6) {
      const anchors = folders.map((folder) => {
        const owned = members.filter((item) => item.folderId === folder.id);
        const desiredX = owned.length ? Math.min(...owned.map((item) => item.x)) : Infinity;
        return { folder, hasMembers: owned.length > 0, desiredX };
      }).sort((left, right) => Number(!left.hasMembers) - Number(!right.hasMembers) || left.desiredX - right.desiredX || String(left.folder.id).localeCompare(String(right.folder.id)));
      if (anchors.length > maxPerRow) {
        const size = sizeOf({ type: 'folder' });
        const stepX = size.width + 48;
        const stepY = size.height + 36;
        anchors.forEach(({ folder }, index) => {
          folder.x = 80 + (index % maxPerRow) * stepX;
          folder.y = folderY + Math.floor(index / maxPerRow) * stepY;
        });
        return;
      }
      let folderCursor = 80;
      for (const { folder, hasMembers, desiredX } of anchors) {
        const x = Math.round(hasMembers ? Math.max(folderCursor, desiredX) : folderCursor);
        folder.x = x;
        folder.y = folderY;
        folderCursor = x + sizeOf(folder).width + 48;
      }
    }

    function overlaps(x, y, occupied, nodeTypes) {
      return occupied.some((item) => {
        const size = nodeSize(item, nodeTypes);
        return x < item.x + size.width + NODE_GAP
          && x + NODE_WIDTH + NODE_GAP > item.x
          && y < item.y + size.height + NODE_GAP
          && y + NODE_HEIGHT + NODE_GAP > item.y;
      });
    }

    function placeGenerated(nodes, sourceId, preferred, nodeTypes) {
      const source = nodes.find((node) => node.id === sourceId && node.type !== 'folder');
      const sourceSize = source ? nodeSize(source, nodeTypes) : null;
      const start = source
        ? { x: source.x + sourceSize.width + 120, y: source.y }
        : { x: Number(preferred?.x) || 80, y: Number(preferred?.y) || 80 };
      const occupied = nodes.filter((node) => node.type !== 'folder' && !node.templateId);
      let y = start.y;
      while (overlaps(start.x, y, occupied, nodeTypes)) {
        y = Math.max(...occupied
          .filter((item) => {
            const size = nodeSize(item, nodeTypes);
            return start.x < item.x + size.width + NODE_GAP && start.x + NODE_WIDTH + NODE_GAP > item.x;
          })
          .map((item) => item.y + nodeSize(item, nodeTypes).height + 48));
      }
      return { x: start.x, y };
    }

    function placeAt(nodes, x, y, nodeTypes) {
      return overlaps(x, y, nodes.filter((node) => node.type !== 'folder' && !node.templateId), nodeTypes) ? placeGenerated(nodes, '', { x, y }, nodeTypes) : { x, y };
    }

    function layoutNodes(nodes, edges = [], nodeTypes = [], measuredSizes = null) {
      const list = nodes.map((node) => ({ ...node }));
      const sizeOf = (node) => {
        const est = nodeSize(node, nodeTypes);
        const measured = measuredSizes && typeof measuredSizes.get === 'function' ? measuredSizes.get(node.id) : null;
        if (!measured) return est;
        const maxH = wideVideoCard(node, nodeTypes) ? 380 : 296;
        return {
          width: Math.max(est.width, Math.ceil(measured.width || 0)),
          height: Math.min(maxH, Math.max(est.height, Math.ceil(measured.height || 0))),
        };
      };
      const active = list.filter((node) => node.type !== 'folder' && !node.templateId);
      const byId = new Map(active.map((node) => [node.id, node]));
      const parents = new Map(active.map((node) => [node.id, new Set()]));
      const children = new Map(active.map((node) => [node.id, new Set()]));
      const primaryParents = new Map(active.map((node) => [node.id, new Set()]));
      const primaryChildren = new Map(active.map((node) => [node.id, new Set()]));
      const writes = new Set(edges.filter((edge) => edge.role === 'target').map((edge) => `${edge.to}:${edge.from}`));
      for (const edge of edges) {
        if (!byId.has(edge.from) || !byId.has(edge.to) || edge.role === 'feedback' || writes.has(`${edge.from}:${edge.to}`)) continue;
        parents.get(edge.to).add(edge.from);
        children.get(edge.from).add(edge.to);
        if (edge.role !== 'skill' && byId.get(edge.from)?.type !== 'skill') {
          primaryParents.get(edge.to).add(edge.from);
          primaryChildren.get(edge.from).add(edge.to);
        }
      }
      const compare = (left, right) => String(left.folderId || '').localeCompare(String(right.folderId || ''))
        || (laneOrder(left) - laneOrder(right))
        || String(left.id).localeCompare(String(right.id));
      const pending = new Map([...parents].map(([id, sources]) => [id, sources.size]));
      const queue = active.filter((node) => !pending.get(node.id)).sort(compare).map((node) => node.id);
      const ranks = new Map(queue.map((id) => [id, 0]));
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const id = queue[cursor];
        for (const child of children.get(id)) {
          ranks.set(child, Math.max(ranks.get(child) || 0, (ranks.get(id) || 0) + 1));
          pending.set(child, pending.get(child) - 1);
          if (pending.get(child) === 0) queue.push(child);
        }
      }
      for (const node of active) if (!ranks.has(node.id)) ranks.set(node.id, 0);
      for (const node of active) {
        if (parents.get(node.id).size > 0) continue;
        const targets = [...children.get(node.id)];
        if (!targets.length) continue;
        const minTargetRank = Math.min(...targets.map((id) => ranks.get(id) || 0));
        if (minTargetRank > 1) ranks.set(node.id, minTargetRank - 1);
      }
      const columns = new Map();
      for (const node of active) {
        const rank = ranks.get(node.id) || 0;
        if (!columns.has(rank)) columns.set(rank, []);
        columns.get(rank).push(node);
      }
      const ordered = [...columns].sort(([left], [right]) => left - right).map(([, items]) => items.sort(compare));
      reduceColumnCrossings(ordered, primaryParents, primaryChildren, parents, children, compare);
      const folders = list.filter((node) => node.type === 'folder');
      if (shouldWrapBands(ordered, folders, edges, sizeOf)) {
        const bands = bandColumns(ordered, edges);
        const folderBand = new Map();
        for (let index = 0; index < bands.length; index += 1) {
          for (const column of bands[index]) for (const node of column) if (node.folderId && !folderBand.has(node.folderId)) folderBand.set(node.folderId, index);
        }
        let cursor = 80;
        for (let index = 0; index < bands.length; index += 1) {
          const band = bands[index];
          const bandFolders = folders.filter((folder) => (folderBand.get(folder.id) ?? 0) === index);
          const originY = bandFolders.length ? cursor + folderGridHeight(bandFolders.length, sizeOf) + 48 : cursor;
          const bottom = placeBand(band, 80, originY, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf);
          if (bandFolders.length) placeFolderRow(bandFolders, band.flat(), sizeOf, cursor);
          cursor = bottom + 156;
        }
      } else {
        const contentTop = folders.length ? 80 + folderGridHeight(folders.length, sizeOf) + 48 : 80;
        placeBand(ordered, 80, contentTop, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf);
        if (folders.length) placeFolderRow(folders, active, sizeOf, 80);
      }
      for (const node of list.filter((item) => item.templateId)) {
        const owner = byId.get(node.templateId);
        if (owner) Object.assign(node, { x: owner.x, y: owner.y });
      }
      return list;
    }

    function layoutFolderMembers(nodes, edges = [], folderId = '', nodeTypes = []) {
      const folder = (nodes || []).find((node) => node.id === folderId && node.type === 'folder');
      if (!folder) return nodes;
      const members = nodes.filter((node) => node.folderId === folderId && !node.templateId);
      if (!members.length) return nodes;
      const memberIds = new Set(members.map((node) => node.id));
      const subEdges = (edges || []).filter((edge) => memberIds.has(edge.from) && memberIds.has(edge.to));
      const arranged = layoutNodes(members, subEdges, nodeTypes);
      const minX = Math.min(...arranged.map((node) => node.x));
      const minY = Math.min(...arranged.map((node) => node.y));
      const folderHeight = nodeSize(folder, nodeTypes).height;
      const originX = Math.round(folder.x);
      let originY = Math.round(folder.y + folderHeight + 48);
      const externals = nodes.filter((node) => !memberIds.has(node.id) && node.id !== folderId && !node.templateId);
      const shifted = (dy) => arranged.map((node) => ({ ...node, x: Math.round(node.x - minX + originX), y: Math.round(node.y - minY + originY + dy) }));
      const collides = (candidate) => candidate.some((item) => {
        const a = nodeSize(item, nodeTypes);
        return externals.some((other) => {
          const b = nodeSize(other, nodeTypes);
          return item.x < other.x + b.width + 32 && item.x + a.width + 32 > other.x
            && item.y < other.y + b.height + 32 && item.y + a.height + 32 > other.y;
        });
      });
      let placed = shifted(0);
      for (let guard = 0; guard < 12 && collides(placed); guard += 1) {
        const clusterMinX = Math.min(...placed.map((item) => item.x));
        const clusterMaxX = Math.max(...placed.map((item) => item.x + nodeSize(item, nodeTypes).width));
        const blockers = externals.filter((other) => {
          const b = nodeSize(other, nodeTypes);
          return other.x < clusterMaxX + 32 && other.x + b.width + 32 > clusterMinX;
        });
        const nextBottom = blockers.length
          ? Math.max(...blockers.map((other) => other.y + nodeSize(other, nodeTypes).height)) + 48
          : originY + 260;
        originY = Math.max(originY + 80, Math.round(nextBottom));
        placed = shifted(0);
      }
      const byId = new Map(placed.map((node) => [node.id, node]));
      return nodes.map((node) => {
        if (node.id === folderId) return { ...node, collapsed: false };
        const moved = byId.get(node.id);
        if (moved) return { ...node, x: moved.x, y: moved.y };
        if (node.templateId && byId.has(node.templateId)) {
          const owner = byId.get(node.templateId);
          return { ...node, x: owner.x, y: owner.y };
        }
        return node;
      });
    }

    function estimateMediaProgress(startedAt, now) {
      const start = Number(startedAt);
      const elapsed = Math.max(0, Math.floor((Number(now) - (Number.isFinite(start) ? start : Number(now))) / 1000));
      const expected = 150;
      const tail = Math.ceil(expected * 0.5);
      if (elapsed <= expected) return { percent: (elapsed / expected) * 90, overtime: false, elapsed };
      const tailElapsed = elapsed - expected;
      if (tailElapsed < tail) {
        const ratio = tailElapsed / tail;
        const ease = (1 - Math.exp(-3 * ratio)) / (1 - Math.exp(-3));
        return { percent: 90 + ease * 9, overtime: false, elapsed };
      }
      return { percent: 99, overtime: true, elapsed };
    }

    function progressLabel(t, progress) {
      if (!progress) return '';
      if (progress.overtime) return `${t('waited')} ${Math.max(1, Math.floor(progress.elapsed / 60))}`;
      return `${Math.floor(progress.percent)}%`;
    }

    function waitingMedia(node, nodeTypes) {
      if (!node || node.status !== 'generating') return false;
      if (!Array.isArray(nodeTypes)) return false;
      const entry = nodeTypes.find((item) => item?.id === node.type);
      return Boolean(entry && (entry.group === 'media' || entry.executor === 'skill-script'));
    }

    function declaredGenerating(node, nodeTypes) {
      return waitingMedia(node, nodeTypes);
    }

    function wideVideoCard(node, nodeTypes) {
      if (!node) return false;
      if (node.media?.kind === 'video') return true;
      if (!Array.isArray(nodeTypes)) return false;
      const entry = nodeTypes.find((item) => item?.id === node.type);
      if (!entry) return false;
      if (entry.group === 'media') return true;
      return Array.isArray(entry.card?.fields) && entry.card.fields.some((field) => field?.display === 'media');
    }

    function generatingUpstreamMap(project, nodeTypes) {
      const result = new Map();
      const nodes = Array.isArray(project?.nodes) ? project.nodes : [];
      const edges = Array.isArray(project?.edges) ? project.edges : [];
      const outgoing = new Map();
      for (const edge of edges) {
        if (edge.role === 'feedback') continue;
        if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
        outgoing.get(edge.from).push(edge.to);
      }
      const queue = [];
      for (const node of nodes) {
        if (waitingMedia(node, nodeTypes)) {
          for (const nextId of outgoing.get(node.id) || []) {
            if (nextId !== node.id && !result.has(nextId)) {
              result.set(nextId, node);
              queue.push({ id: nextId, source: node });
            }
          }
        }
      }
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const { id, source } = queue[cursor];
        for (const nextId of outgoing.get(id) || []) {
          if (nextId !== source.id && !result.has(nextId)) {
            result.set(nextId, source);
            queue.push({ id: nextId, source });
          }
        }
      }
      return result;
    }

    function generatingUpstream(project, nodeId, nodeTypes) {
      return generatingUpstreamMap(project, nodeTypes).get(nodeId) || null;
    }

    function visibleNodes(nodes) {
      const collapsed = new Set(nodes.filter((node) => node.type === 'folder' && node.collapsed).map((node) => node.id));
      return nodes.filter((node) => !node.templateId && (!node.folderId || !collapsed.has(node.folderId)));
    }

    function portPoint(node, side, nodeTypes, measuredSizes = null) {
      const width = wideVideoCard(node, nodeTypes) ? 360 : NODE_WIDTH;
      const measured = measuredSizes && typeof measuredSizes.get === 'function' ? measuredSizes.get(node.id) : null;
      const fallback = nodeSize(node, nodeTypes);
      const height = measured?.height || fallback.height;
      return { x: side === 'left' ? node.x : node.x + width, y: Math.round(node.y + height / 2) };
    }

    function curve(x1, y1, x2, y2, fromSide, toSide) {
      const dx = Math.max(44, Math.min(180, Math.abs(x2 - x1) * 0.44));
      const leave = fromSide === 'left' ? -dx : dx;
      const arrive = toSide === 'right' ? dx : -dx;
      return `M ${x1} ${y1} C ${x1 + leave} ${y1}, ${x2 + arrive} ${y2}, ${x2} ${y2}`;
    }

    function roundedOrthogonal(points, radius = 12) {
      if (points.length < 2) return '';
      const clean = [points[0]];
      for (let i = 1; i < points.length; i += 1) {
        const prev = clean[clean.length - 1];
        if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= 0.5) clean.push(points[i]);
      }
      if (clean.length < 2) return `M ${points[0].x} ${points[0].y}`;
      const collapsed = [clean[0]];
      for (let i = 1; i < clean.length - 1; i += 1) {
        const a = collapsed[collapsed.length - 1];
        const b = clean[i];
        const c = clean[i + 1];
        const colinear = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5)
          || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
        if (!colinear) collapsed.push(b);
      }
      collapsed.push(clean[clean.length - 1]);
      if (collapsed.length === 2) return `M ${collapsed[0].x} ${collapsed[0].y} L ${collapsed[1].x} ${collapsed[1].y}`;
      const out = [`M ${collapsed[0].x} ${collapsed[0].y}`];
      for (let i = 1; i < collapsed.length - 1; i += 1) {
        const prev = collapsed[i - 1];
        const curr = collapsed[i];
        const next = collapsed[i + 1];
        const v1x = curr.x - prev.x;
        const v1y = curr.y - prev.y;
        const v2x = next.x - curr.x;
        const v2y = next.y - curr.y;
        const l1 = Math.hypot(v1x, v1y);
        const l2 = Math.hypot(v2x, v2y);
        if (l1 < 1 || l2 < 1) {
          out.push(`L ${curr.x} ${curr.y}`);
          continue;
        }
        const r = Math.min(radius, l1 / 2, l2 / 2);
        const p1x = curr.x - (v1x / l1) * r;
        const p1y = curr.y - (v1y / l1) * r;
        const p2x = curr.x + (v2x / l2) * r;
        const p2y = curr.y + (v2y / l2) * r;
        out.push(`L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}, ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
      }
      const last = collapsed[collapsed.length - 1];
      out.push(`L ${last.x} ${last.y}`);
      return out.join(' ');
    }

    function detectHorizontalBands(obstacles) {
      if (!Array.isArray(obstacles) || !obstacles.length) return [];
      const sorted = [...obstacles].sort((a, b) => a.y - b.y);
      const raw = [];
      for (const box of sorted) {
        const prev = raw.at(-1);
        const top = box.y;
        const bottom = box.y + box.height;
        if (!prev || top > prev.bottom + 100) {
          raw.push({ top, bottom, minX: box.x, maxX: box.x + box.width });
        } else {
          prev.bottom = Math.max(prev.bottom, bottom);
          prev.minX = Math.min(prev.minX, box.x);
          prev.maxX = Math.max(prev.maxX, box.x + box.width);
        }
      }
      const merged = [];
      for (const item of raw) {
        const prev = merged.at(-1);
        const isWrapBand = prev
          && item.top - prev.bottom >= 100
          && item.minX <= prev.minX + 160
          && prev.maxX - item.minX >= 360;
        if (!prev || isWrapBand) {
          merged.push({ ...item });
        } else {
          prev.bottom = Math.max(prev.bottom, item.bottom);
          prev.minX = Math.min(prev.minX, item.minX);
          prev.maxX = Math.max(prev.maxX, item.maxX);
        }
      }
      return merged.map((item) => [item.top, item.bottom]);
    }

    function bandIndexOf(bands, box) {
      if (!box || !bands.length) return -1;
      const cy = box.y + box.height / 2;
      for (let i = 0; i < bands.length; i += 1) {
        if (cy >= bands[i][0] - 28 && cy <= bands[i][1] + 28) return i;
      }
      return -1;
    }

    function bezierHighway(start, end, outX, inX, laneY) {
      const sy = start.y;
      const ey = end.y;
      const dx1 = Math.max(18, Math.abs(outX - start.x));
      const dx2 = Math.max(18, Math.abs(end.x - inX));
      const dir = inX >= outX ? 1 : -1;
      const hSpan = Math.abs(inX - outX);
      const r1 = Math.min(28, Math.abs(laneY - sy) * 0.45, Math.max(14, hSpan * 0.3));
      const r2 = Math.min(28, Math.abs(laneY - ey) * 0.45, Math.max(14, hSpan * 0.3));
      const sign1 = laneY >= sy ? 1 : -1;
      const sign2 = ey >= laneY ? 1 : -1;
      const y1Turn = laneY - sign1 * r1;
      const y2Turn = laneY + sign2 * r2;
      const x1Join = outX + dir * r1;
      const x2Join = inX - dir * r2;
      const mid1Y = (sy + y1Turn) / 2;
      const mid2Y = (y2Turn + ey) / 2;
      return [
        `M ${start.x} ${sy}`,
        `C ${(start.x + dx1).toFixed(1)} ${sy}, ${outX.toFixed(1)} ${sy}, ${outX.toFixed(1)} ${mid1Y.toFixed(1)}`,
        `L ${outX.toFixed(1)} ${y1Turn.toFixed(1)}`,
        `C ${outX.toFixed(1)} ${laneY.toFixed(1)}, ${outX.toFixed(1)} ${laneY.toFixed(1)}, ${x1Join.toFixed(1)} ${laneY.toFixed(1)}`,
        `L ${x2Join.toFixed(1)} ${laneY.toFixed(1)}`,
        `C ${inX.toFixed(1)} ${laneY.toFixed(1)}, ${inX.toFixed(1)} ${laneY.toFixed(1)}, ${inX.toFixed(1)} ${y2Turn.toFixed(1)}`,
        `L ${inX.toFixed(1)} ${mid2Y.toFixed(1)}`,
        `C ${inX.toFixed(1)} ${ey}, ${(end.x - dx2).toFixed(1)} ${ey}, ${end.x} ${ey}`,
      ].join(' ');
    }

    function bezierCorridor(start, end, laneY, stub = 32) {
      const outX = start.x + stub;
      const inX = end.x - stub;
      if (end.x <= start.x + 28) return bezierHighway(start, end, outX, inX, laneY);
      const midX = (outX + inX) / 2;
      const sy = start.y;
      const ey = end.y;
      const arch1 = Math.max(36, Math.min(140, Math.abs(midX - start.x) * 0.55));
      const arch2 = Math.max(36, Math.min(140, Math.abs(end.x - midX) * 0.55));
      return `M ${start.x} ${sy} C ${(start.x + arch1).toFixed(1)} ${sy}, ${(midX - arch1 * 0.65).toFixed(1)} ${laneY.toFixed(1)}, ${midX.toFixed(1)} ${laneY.toFixed(1)} C ${(midX + arch2 * 0.65).toFixed(1)} ${laneY.toFixed(1)}, ${(end.x - arch2).toFixed(1)} ${ey}, ${end.x} ${ey}`;
    }

    function routeEdge(start, end, obstacles = [], options = {}) {
      const { fromId = '', toId = '', laneIndex = 0, mode = 'smoothstep', role = 'source', fromBox = null, toBox = null, trunkX = null, corridorOffset = 0, bands = null, exitStub = 28, entryStub = 28 } = options;
      const style = mode === 'bezier' ? 'bezier' : 'smoothstep';
      const stub = 28;
      const laneStep = (laneIndex % 6) * 10;
      const foreign = obstacles.filter((box) => box.id !== fromId && box.id !== toId);
      const allBands = Array.isArray(bands) ? bands : detectHorizontalBands(obstacles);
      const fromBand = bandIndexOf(allBands, fromBox);
      const toBand = bandIndexOf(allBands, toBox);

      function hitsHorizontal(x1, x2, y, boxes, pad = 9) {
        const lo = Math.min(x1, x2) + 4;
        const hi = Math.max(x1, x2) - 4;
        if (hi <= lo) return false;
        for (const box of boxes) {
          if (box.x - pad < hi && box.x + box.width + pad > lo && y > box.y - pad && y < box.y + box.height + pad) return true;
        }
        return false;
      }

      function hitsVertical(x, y1, y2, boxes, pad = 10) {
        const lo = Math.min(y1, y2) - 6;
        const hi = Math.max(y1, y2) + 6;
        for (const box of boxes) {
          if (x > box.x - pad && x < box.x + box.width + pad && box.y < hi && box.y + box.height > lo) return true;
        }
        return false;
      }

      if (role !== 'feedback' && fromBand >= 0 && toBand >= 0 && fromBand !== toBand) {
        const upperBandIdx = Math.min(fromBand, toBand);
        const lowerBandIdx = upperBandIdx + 1;
        const gutterTop = allBands[upperBandIdx][1];
        const gutterBottom = allBands[lowerBandIdx][0];
        if (gutterBottom - gutterTop >= 40) {
          const rawLane = Math.round((gutterTop + gutterBottom) / 2) + corridorOffset;
          const laneY = Math.max(gutterTop + 14, Math.min(gutterBottom - 14, rawLane));
          const outX = Math.round(start.x + exitStub);
          const inX = Math.round(end.x - entryStub);
          const d = style === 'bezier'
            ? bezierHighway(start, end, outX, inX, laneY)
            : roundedOrthogonal([
              start,
              { x: outX, y: start.y },
              { x: outX, y: laneY },
              { x: inX, y: laneY },
              { x: inX, y: end.y },
              end,
            ], 14);
          return { d, midX: (outX + inX) / 2, midY: laneY, isDetour: true };
        }
      }

      if (role === 'feedback' || end.x <= start.x + 28) {
        const spanLo = Math.min(start.x, end.x) - stub - 16;
        const spanHi = Math.max(start.x, end.x) + stub + 16;
        const sameBandBoxes = fromBand >= 0 && fromBand === toBand
          ? obstacles.filter((box) => bandIndexOf(allBands, box) === fromBand && box.x < spanHi && box.x + box.width > spanLo)
          : obstacles.filter((box) => box.x < spanHi && box.x + box.width > spanLo);
        const inSpan = sameBandBoxes.length ? sameBandBoxes : obstacles.filter((box) => box.x < spanHi && box.x + box.width > spanLo);
        const topMin = inSpan.length
          ? Math.min(...inSpan.map((box) => box.y))
          : Math.min(fromBox ? fromBox.y : start.y - 40, toBox ? toBox.y : end.y - 40);
        const bottomMax = inSpan.length
          ? Math.max(...inSpan.map((box) => box.y + box.height))
          : Math.max(fromBox ? fromBox.y + fromBox.height : start.y + 120, toBox ? toBox.y + toBox.height : end.y + 120);
        const topLane = Math.round(topMin - 30 - laneStep - Math.abs(corridorOffset));
        const bottomLane = Math.round(bottomMax + 30 + laneStep + Math.abs(corridorOffset));
        const hasBandAbove = fromBand > 0 && topLane < allBands[fromBand - 1][1] + 20;
        const hasBandBelow = fromBand >= 0 && fromBand + 1 < allBands.length && bottomLane > allBands[fromBand + 1][0] - 20;
        const topCost = Math.abs(topLane - start.y) + Math.abs(topLane - end.y) + (hasBandAbove ? 500 : 0);
        const bottomCost = Math.abs(bottomLane - start.y) + Math.abs(bottomLane - end.y) + (hasBandBelow ? 500 : 0);
        const laneY = topCost <= bottomCost ? topLane : bottomLane;
        const outX = Math.round(start.x + exitStub);
        const inX = Math.round(end.x - entryStub);
        const d = style === 'bezier'
          ? bezierHighway(start, end, outX, inX, laneY)
          : roundedOrthogonal([
            start,
            { x: outX, y: start.y },
            { x: outX, y: laneY },
            { x: inX, y: laneY },
            { x: inX, y: end.y },
            end,
          ], 14);
        return { d, midX: (outX + inX) / 2, midY: laneY, isDetour: true };
      }

      const minX = start.x + 12;
      const maxX = end.x - 12;
      const spanBoxes = maxX > minX + 16
        ? foreign.filter((box) => box.x < maxX && box.x + box.width > minX)
        : [];

      if (style === 'bezier') {
        const dx = Math.max(44, Math.min(180, Math.abs(end.x - start.x) * 0.44));
        const c1x = start.x + dx;
        const c2x = end.x - dx;
        let blocked = false;
        if (spanBoxes.length) {
          for (let step = 1; step <= 14; step += 1) {
            const t = step / 15;
            const u = 1 - t;
            const px = u * u * u * start.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * end.x;
            const py = u * u * u * start.y + 3 * u * u * t * start.y + 3 * u * t * t * end.y + t * t * t * end.y;
            if (spanBoxes.some((box) => px >= box.x - 6 && px <= box.x + box.width + 6 && py >= box.y - 6 && py <= box.y + box.height + 6)) {
              blocked = true;
              break;
            }
          }
        }
        if (!blocked) {
          return {
            d: curve(start.x, start.y, end.x, end.y, 'right', 'left'),
            midX: (start.x + end.x) / 2,
            midY: (start.y + end.y) / 2,
            isDetour: false,
          };
        }
      }

      if (style === 'smoothstep' && Math.abs(end.y - start.y) <= 2 && !hitsHorizontal(start.x, end.x, start.y, spanBoxes)) {
        return {
          d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
          midX: (start.x + end.x) / 2,
          midY: start.y,
          isDetour: false,
        };
      }

      if (style === 'smoothstep') {
        const minTrunk = start.x + 20;
        const maxTrunk = end.x - 20;
        const center = Math.round((start.x + end.x) / 2);
        const xIntervals = spanBoxes.map((box) => [box.x, box.x + box.width]).sort((a, b) => a[0] - b[0]);
        const mergedX = [];
        for (const [x0, x1] of xIntervals) {
          const prev = mergedX.at(-1);
          if (!prev || x0 > prev[1]) mergedX.push([x0, x1]);
          else prev[1] = Math.max(prev[1], x1);
        }
        const gapTrunks = [];
        if (mergedX.length) {
          if (mergedX[0][0] - start.x >= 26) gapTrunks.push(Math.round((start.x + mergedX[0][0]) / 2));
          for (let i = 0; i < mergedX.length - 1; i += 1) {
            if (mergedX[i + 1][0] - mergedX[i][1] >= 24) gapTrunks.push(Math.round((mergedX[i][1] + mergedX[i + 1][0]) / 2));
          }
          if (end.x - mergedX.at(-1)[1] >= 26) gapTrunks.push(Math.round((mergedX.at(-1)[1] + end.x) / 2));
        }
        const rawCandidates = [
          ...(Number.isFinite(trunkX) ? [trunkX] : []),
          center,
          ...gapTrunks,
          start.x + 32,
          end.x - 32,
          center - 16,
          center + 16,
        ];
        const trunkCandidates = rawCandidates
          .map((x) => Math.max(minTrunk, Math.min(maxTrunk, Math.round(x))))
          .filter((x, idx, arr) => arr.indexOf(x) === idx);
        for (const candX of trunkCandidates) {
          if (!hitsHorizontal(start.x, candX, start.y, spanBoxes)
            && !hitsVertical(candX, start.y, end.y, spanBoxes)
            && !hitsHorizontal(candX, end.x, end.y, spanBoxes)) {
            const pts = [
              start,
              { x: candX, y: start.y },
              { x: candX, y: end.y },
              end,
            ];
            return { d: roundedOrthogonal(pts, 12), midX: candX, midY: (start.y + end.y) / 2, isDetour: false };
          }
        }
      }

      const boxes = spanBoxes.length ? spanBoxes : foreign;
      const intervals = boxes
        .map((box) => [box.y, box.y + box.height])
        .sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const [top, bottom] of intervals) {
        const prev = merged.at(-1);
        if (!prev || top > prev[1]) merged.push([top, bottom]);
        else prev[1] = Math.max(prev[1], bottom);
      }
      const candidates = merged.length ? [
        merged[0][0] - 24 - laneStep - Math.abs(corridorOffset),
        merged.at(-1)[1] + 24 + laneStep + Math.abs(corridorOffset),
      ] : [Math.min(start.y, end.y) - 28 - laneStep];
      for (let i = 0; i < merged.length - 1; i += 1) {
        const gapStart = merged[i][1];
        const gapEnd = merged[i + 1][0];
        const gap = gapEnd - gapStart;
        if (gap >= 22) {
          const half = Math.max(0, Math.floor((gap - 16) / 2));
          const offset = Math.max(-half, Math.min(half, corridorOffset));
          candidates.push(Math.round((gapStart + gapEnd) / 2) + offset);
        }
      }
      let laneY = candidates[0];
      let bestCost = Math.abs(laneY - start.y) + Math.abs(laneY - end.y);
      for (let i = 1; i < candidates.length; i += 1) {
        const cost = Math.abs(candidates[i] - start.y) + Math.abs(candidates[i] - end.y);
        if (cost < bestCost) {
          bestCost = cost;
          laneY = candidates[i];
        }
      }
      if (style === 'bezier') {
        return { d: bezierCorridor(start, end, laneY, stub), midX: (start.x + end.x) / 2, midY: laneY, isDetour: true };
      }
      const outX = Math.min(end.x - stub, start.x + stub + Math.min(18, Math.max(0, Math.abs(corridorOffset) * 0.5)));
      const inX = Math.max(outX + 16, end.x - stub - Math.min(18, Math.max(0, Math.abs(corridorOffset) * 0.5)));
      const pts = [
        start,
        { x: outX, y: start.y },
        { x: outX, y: laneY },
        { x: inX, y: laneY },
        { x: inX, y: end.y },
        end,
      ];
      return { d: roundedOrthogonal(pts, 12), midX: (outX + inX) / 2, midY: laneY, isDetour: true };
    }

    function routeGraphEdges(targetEdges, obstacles, boxesById, options = {}) {
      const { mode = 'smoothstep', nodeTypes = [], measuredSizes = null } = options;
      const bands = detectHorizontalBands(obstacles);
      const outGroups = new Map();
      const inGroups = new Map();
      for (const { edge, from, to } of targetEdges) {
        const fromBox = boxesById.get(from.id);
        const toBox = boxesById.get(to.id);
        const fy = fromBox ? fromBox.y + fromBox.height / 2 : from.y;
        const ty = toBox ? toBox.y + toBox.height / 2 : to.y;
        if (!outGroups.has(from.id)) outGroups.set(from.id, []);
        outGroups.get(from.id).push({ edgeId: edge.id, peerY: ty, isSkill: edge.role === 'skill' });
        if (!inGroups.has(to.id)) inGroups.set(to.id, []);
        inGroups.get(to.id).push({ edgeId: edge.id, peerY: fy, isSkill: edge.role === 'skill' });
      }
      const outSlot = new Map();
      for (const list of outGroups.values()) {
        list.sort((a, b) => Number(a.isSkill) - Number(b.isSkill) || a.peerY - b.peerY);
        list.forEach((item, idx) => outSlot.set(item.edgeId, { idx, total: list.length }));
      }
      const inSlot = new Map();
      for (const list of inGroups.values()) {
        list.sort((a, b) => Number(a.isSkill) - Number(b.isSkill) || a.peerY - b.peerY);
        list.forEach((item, idx) => inSlot.set(item.edgeId, { idx, total: list.length }));
      }
      const gapGroups = new Map();
      const corridorBuckets = new Map();
      const bandBusSources = new Map();
      const colExitSources = new Map();
      const colEntryTargets = new Map();
      const pre = targetEdges.map((item) => {
        const { edge, from, to } = item;
        const fromBox = boxesById.get(from.id);
        const toBox = boxesById.get(to.id);
        const fromBand = bandIndexOf(bands, fromBox);
        const toBand = bandIndexOf(bands, toBox);
        const crossBand = edge.role !== 'feedback' && fromBand >= 0 && toBand >= 0 && fromBand !== toBand;
        const baseStart = portPoint(from, 'right', nodeTypes, measuredSizes);
        const baseEnd = portPoint(to, 'left', nodeTypes, measuredSizes);
        const outInfo = outSlot.get(edge.id);
        const inInfo = inSlot.get(edge.id);
        const outSpread = outInfo && outInfo.total > 1 ? Math.min(22, (outInfo.total - 1) * 6) : 0;
        const inSpread = inInfo && inInfo.total > 1 ? Math.min(22, (inInfo.total - 1) * 6) : 0;
        const outOffset = outSpread ? Math.round(((outInfo.idx / (outInfo.total - 1)) - 0.5) * outSpread) : 0;
        const inOffset = inSpread ? Math.round(((inInfo.idx / (inInfo.total - 1)) - 0.5) * inSpread) : 0;
        const start = { x: baseStart.x, y: baseStart.y + outOffset };
        const end = { x: baseEnd.x, y: baseEnd.y + inOffset };
        const gapKey = `${Math.round(start.x / 32)}:${Math.round(end.x / 32)}`;
        if (edge.role !== 'feedback' && !crossBand && end.x > start.x + 28) {
          if (!gapGroups.has(gapKey)) gapGroups.set(gapKey, new Set());
          gapGroups.get(gapKey).add(from.id);
        }
        const bandKey = crossBand ? `band:${Math.min(fromBand, toBand)}` : '';
        if (crossBand) {
          if (!bandBusSources.has(bandKey)) bandBusSources.set(bandKey, new Set());
          bandBusSources.get(bandKey).add(from.id);
          const exitColKey = `${fromBand}:${Math.round(start.x / 40)}`;
          if (!colExitSources.has(exitColKey)) colExitSources.set(exitColKey, new Set());
          colExitSources.get(exitColKey).add(from.id);
          const entryColKey = `${toBand}:${Math.round(end.x / 40)}`;
          if (!colEntryTargets.has(entryColKey)) colEntryTargets.set(entryColKey, new Set());
          colEntryTargets.get(entryColKey).add(`${to.id}:${from.id}`);
        }
        const bucketKey = edge.role === 'feedback'
          ? 'feedback'
          : (crossBand ? bandKey : (end.x <= start.x + 28 ? 'wrap' : `skip:${Math.round(Math.min(start.y, end.y) / 140)}`));
        if (!corridorBuckets.has(bucketKey)) corridorBuckets.set(bucketKey, []);
        corridorBuckets.get(bucketKey).push(edge.id);
        return { ...item, start, end, gapKey, bucketKey, crossBand, fromBand, toBand, bandKey };
      });
      const gapSourceOrder = new Map();
      for (const [gapKey, sourceIds] of gapGroups) {
        const sorted = [...sourceIds].sort((a, b) => (boxesById.get(a)?.y || 0) - (boxesById.get(b)?.y || 0));
        gapSourceOrder.set(gapKey, sorted);
      }
      const bandSourceOrder = new Map();
      for (const [bandKey, sourceIds] of bandBusSources) {
        const sorted = [...sourceIds].sort((a, b) => {
          const ba = boxesById.get(a);
          const bb = boxesById.get(b);
          return (ba?.x || 0) - (bb?.x || 0) || (ba?.y || 0) - (bb?.y || 0);
        });
        bandSourceOrder.set(bandKey, sorted);
      }
      const exitOrder = new Map();
      for (const [key, sourceIds] of colExitSources) {
        exitOrder.set(key, [...sourceIds].sort((a, b) => (boxesById.get(a)?.y || 0) - (boxesById.get(b)?.y || 0)));
      }
      const entryOrder = new Map();
      for (const [key, pairIds] of colEntryTargets) {
        entryOrder.set(key, [...pairIds].sort());
      }
      return pre.map(({ edge, from, to, start, end, gapKey, bucketKey, crossBand, fromBand, toBand, bandKey }, edgeIdx) => {
        const sourcesInGap = gapSourceOrder.get(gapKey) || [];
        const srcIdx = sourcesInGap.indexOf(from.id);
        const span = Math.max(40, end.x - start.x);
        const center = (start.x + end.x) / 2;
        const stepX = Math.min(12, Math.max(6, Math.floor((span - 44) / Math.max(2, sourcesInGap.length + 1))));
        const trunkX = sourcesInGap.length > 1 && srcIdx >= 0
          ? Math.round(center + (srcIdx - (sourcesInGap.length - 1) / 2) * stepX)
          : Math.round(center);
        let corridorOffset = 0;
        let exitStub = 28;
        let entryStub = 28;
        if (crossBand) {
          const orderedSources = bandSourceOrder.get(bandKey) || [];
          const busIdx = orderedSources.indexOf(from.id);
          const busStep = Math.min(14, Math.max(8, Math.floor(110 / Math.max(2, orderedSources.length))));
          corridorOffset = orderedSources.length > 1 && busIdx >= 0
            ? Math.round((busIdx - (orderedSources.length - 1) / 2) * busStep)
            : 0;
          const exitColKey = `${fromBand}:${Math.round(start.x / 40)}`;
          const exits = exitOrder.get(exitColKey) || [];
          const exIdx = exits.indexOf(from.id);
          exitStub = 22 + Math.max(0, exIdx) * 10;
          const entryColKey = `${toBand}:${Math.round(end.x / 40)}`;
          const entries = entryOrder.get(entryColKey) || [];
          const enIdx = entries.indexOf(`${to.id}:${from.id}`);
          entryStub = 22 + Math.min(5, Math.max(0, enIdx)) * 8;
        } else {
          const bucket = corridorBuckets.get(bucketKey) || [];
          const bIdx = bucket.indexOf(edge.id);
          corridorOffset = bucket.length > 1 && bIdx >= 0
            ? Math.round((bIdx - (bucket.length - 1) / 2) * 10)
            : 0;
        }
        const routed = routeEdge(start, end, obstacles, {
          fromId: from.id,
          toId: to.id,
          laneIndex: edgeIdx,
          mode,
          role: edge.role || 'source',
          fromBox: boxesById.get(from.id),
          toBox: boxesById.get(to.id),
          trunkX,
          corridorOffset,
          bands,
          exitStub,
          entryStub,
        });
        const dist = Math.hypot(end.x - start.x, end.y - start.y);
        const labelOverlapsCard = obstacles.some((box) => routed.midX >= box.x - 14 && routed.midX <= box.x + box.width + 14 && routed.midY >= box.y - 12 && routed.midY <= box.y + box.height + 12);
        return { edge, from, to, routed, span: dist, labelOverlapsCard };
      });
    }

    function mediaSrc(media) {
      if (!media) return '';
      if (media.id) return `/ai-theater/media/${media.id}`;
      return media.remoteUrl || media.url || '';
    }

    function mergeMedia(local, server) {
      const byId = new Map((server.nodes || []).map((node) => [node.id, node]));
      const edgesById = new Map((server.edges || []).map((edge) => [edge.id, edge]));
      return {
        ...local,
        workflow: server.workflow || local.workflow,
        execution: server.execution || local.execution,
        workflowBinding: server.workflowBinding || local.workflowBinding,
        templateDraft: server.templateDraft === true,
        evolution: server.evolution || local.evolution,
        events: server.events || local.events,
        diagnostics: server.diagnostics || local.diagnostics,
        blockingAlert: Object.hasOwn(server, 'blockingAlert') ? server.blockingAlert : (local.blockingAlert || null),
        ...(Object.hasOwn(server, 'nodeTypeErrors') ? { nodeTypeErrors: server.nodeTypeErrors } : (local.nodeTypeErrors ? { nodeTypeErrors: local.nodeTypeErrors } : {})),
        edges: (local.edges || []).map((edge) => {
          const remote = edgesById.get(edge.id);
          const sameTarget = edge.role === 'target' && remote?.role === edge.role && remote.from === edge.from && remote.to === edge.to;
          return {
            ...edge,
            readHash: sameTarget ? remote.readHash || '' : '',
            selfStamp: sameTarget ? remote.selfStamp || '' : '',
            sourceStamp: sameTarget ? remote.sourceStamp || '' : '',
            loopCount: sameTarget ? remote.loopCount || 0 : 0,
            verdict: sameTarget ? remote.verdict || '' : '',
          };
        }),
        nodes: local.nodes.map((node) => {
          const remote = byId.get(node.id);
          if (!remote) return node;
          return {
            ...node,
            status: remote.status,
            error: remote.error,
            media: remote.media,
            images: remote.images,
            lastRequest: remote.lastRequest,
            body: remote.status === 'done' && typeof remote.body === 'string' ? remote.body : node.body,
            cards: remote.cards || node.cards,
            inputHash: remote.inputHash || node.inputHash,
            subscribe: Array.isArray(remote.subscribe) ? remote.subscribe : node.subscribe,
            slots: Array.isArray(remote.slots) && remote.slots.length ? remote.slots : node.slots,
            frozen: remote.frozen === true,
            output: remote.output || {},
          };
        }),
      };
    }

    function adoptRemoteGraph(local, remote) {
      if (!local || !remote || local.id !== remote.id) return local;
      const nodes = local.nodes.slice();
      const nodeIds = new Set(nodes.map((node) => node.id));
      for (const node of remote.nodes || []) if (!nodeIds.has(node.id)) nodes.push(node);
      const edges = local.edges.slice();
      const edgeIds = new Set(edges.map((edge) => edge.id));
      const ids = new Set(nodes.map((node) => node.id));
      for (const edge of remote.edges || []) {
        if (edgeIds.has(edge.id) || !ids.has(edge.from) || !ids.has(edge.to)) continue;
        edges.push(edge);
      }
      return mergeMedia({ ...local, nodes, edges }, remote);
    }

    const IOS_BEZIER = [0.32, 0.72, 0, 1];

    function cubicBezierEase(x1, y1, x2, y2, t) {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      const cx = 3 * x1;
      const bx = 3 * (x2 - x1) - cx;
      const ax = 1 - cx - bx;
      const cy = 3 * y1;
      const by = 3 * (y2 - y1) - cy;
      const ay = 1 - cy - by;
      const sampleX = (u) => ((ax * u + bx) * u + cx) * u;
      const sampleY = (u) => ((ay * u + by) * u + cy) * u;
      const sampleDerivX = (u) => (3 * ax * u + 2 * bx) * u + cx;
      let lo = 0;
      let hi = 1;
      let u = t;
      for (let i = 0; i < 8; i += 1) {
        const err = sampleX(u) - t;
        if (Math.abs(err) < 1e-6) return sampleY(u);
        if (err > 0) hi = u;
        else lo = u;
        const deriv = sampleDerivX(u);
        if (Math.abs(deriv) > 1e-6) {
          const next = u - err / deriv;
          u = next > lo && next < hi ? next : (lo + hi) / 2;
        } else {
          u = (lo + hi) / 2;
        }
      }
      for (let i = 0; i < 12; i += 1) {
        const err = sampleX(u) - t;
        if (Math.abs(err) < 1e-6) break;
        if (err > 0) hi = u;
        else lo = u;
        u = (lo + hi) / 2;
      }
      return sampleY(u);
    }

    function iosEase(t) {
      return cubicBezierEase(IOS_BEZIER[0], IOS_BEZIER[1], IOS_BEZIER[2], IOS_BEZIER[3], t);
    }

    function interpolateCameraView(fromView, toView, easedProgress, rect) {
      const p = Math.max(0, Math.min(1, Number(easedProgress) || 0));
      if (p <= 0) return { x: fromView.x, y: fromView.y, zoom: fromView.zoom };
      if (p >= 1) return { x: toView.x, y: toView.y, zoom: toView.zoom };
      const cx = (rect?.width || 0) / 2;
      const cy = (rect?.height || 0) / 2;
      const z0 = Math.max(0.02, fromView?.zoom || 1);
      const z1 = Math.max(0.02, toView?.zoom || 1);
      const wx0 = (cx - (fromView?.x || 0)) / z0;
      const wy0 = (cy - (fromView?.y || 0)) / z0;
      const wx1 = (cx - (toView?.x || 0)) / z1;
      const wy1 = (cy - (toView?.y || 0)) / z1;
      const wx = wx0 + (wx1 - wx0) * p;
      const wy = wy0 + (wy1 - wy0) * p;
      const zoom = z0 * Math.pow(z1 / z0, p);
      return { zoom, x: cx - wx * zoom, y: cy - wy * zoom };
    }

    function cameraDurationMs(fromView, toView, rect) {
      if (!fromView || !toView) return 520;
      const z0 = Math.max(0.02, fromView.zoom || 1);
      const z1 = Math.max(0.02, toView.zoom || 1);
      const cx = (rect?.width || 0) / 2;
      const cy = (rect?.height || 0) / 2;
      const wx0 = (cx - (fromView.x || 0)) / z0;
      const wy0 = (cy - (fromView.y || 0)) / z0;
      const wx1 = (cx - (toView.x || 0)) / z1;
      const wy1 = (cy - (toView.y || 0)) / z1;
      const dist = Math.hypot(wx1 - wx0, wy1 - wy0);
      const zoomSpan = Math.abs(Math.log(z1 / z0));
      return Math.round(Math.min(680, Math.max(460, 440 + dist * 0.14 + zoomSpan * 180)));
    }

    function computeActiveFocus(project, options = {}) {
      const allNodes = Array.isArray(project?.nodes) ? project.nodes : [];
      const rawEdges = Array.isArray(project?.edges) ? project.edges : [];
      const nodesById = options.nodesById || new Map(allNodes.map((node) => [node.id, node]));
      const shownNodes = options.shownNodes || visibleNodes(allNodes);
      const shownSet = new Set(shownNodes.map((node) => node.id));
      let workersByTemplate = options.workersByTemplate;
      let membersByFolder = options.membersByFolder;
      if (!workersByTemplate || !membersByFolder) {
        workersByTemplate = new Map();
        membersByFolder = new Map();
        for (const node of allNodes) {
          if (node.templateId) {
            if (!workersByTemplate.has(node.templateId)) workersByTemplate.set(node.templateId, []);
            workersByTemplate.get(node.templateId).push(node);
          }
          if (node.folderId) {
            if (!membersByFolder.has(node.folderId)) membersByFolder.set(node.folderId, []);
            membersByFolder.get(node.folderId).push(node);
          }
        }
      }
      const visibleEnd = (id) => {
        if (shownSet.has(id)) return nodesById.get(id) || null;
        const hidden = nodesById.get(id);
        if (hidden?.templateId && shownSet.has(hidden.templateId)) return nodesById.get(hidden.templateId) || null;
        const folder = hidden?.folderId ? nodesById.get(hidden.folderId) : null;
        return folder?.type === 'folder' && folder.collapsed && shownSet.has(folder.id) ? folder : null;
      };
      const resolvedEdges = Array.isArray(options.resolvedEdges)
        ? options.resolvedEdges
        : rawEdges.map((edge) => {
          const from = visibleEnd(edge.from);
          const to = visibleEnd(edge.to);
          return from && to && from.id !== to.id ? { edge, from, to } : null;
        }).filter(Boolean);
      const folderHasGenerating = (folderId, predicate) => {
        const folder = nodesById.get(folderId);
        if (!folder || folder.type !== 'folder' || !folder.collapsed) return false;
        const members = membersByFolder.get(folderId) || [];
        return members.some((member) => member.status === 'generating' && (!predicate || predicate(member)));
      };
      const activeWorkerTargets = new Map();
      const templatesWithWorkerTargetEdges = new Set();
      for (const edge of rawEdges) {
        if (edge.role !== 'target') continue;
        const rawFrom = nodesById.get(edge.from);
        if (!rawFrom?.templateId) continue;
        templatesWithWorkerTargetEdges.add(rawFrom.templateId);
        if (rawFrom.status === 'generating') {
          if (!activeWorkerTargets.has(rawFrom.templateId)) activeWorkerTargets.set(rawFrom.templateId, new Set());
          activeWorkerTargets.get(rawFrom.templateId).add(edge.to);
          const visibleTo = visibleEnd(edge.to);
          if (visibleTo) activeWorkerTargets.get(rawFrom.templateId).add(visibleTo.id);
        }
      }
      const activeEdgeIds = new Set();
      const activeNodeIds = new Set();
      const targetsWithActiveWriter = new Set();
      for (const { edge, from, to } of resolvedEdges) {
        if (edge.role !== 'target') continue;
        const rawFrom = nodesById.get(edge.from) || from;
        const rawTo = nodesById.get(edge.to) || to;
        let executing = false;
        if (rawFrom.templateId) {
          executing = rawFrom.status === 'generating';
        } else {
          const workers = workersByTemplate.get(from.id) || [];
          if (rawFrom.status === 'generating' || folderHasGenerating(from.id)) {
            executing = !rawTo?.frozen;
          } else if (workers.length > 0) {
            const activeTargets = activeWorkerTargets.get(from.id);
            if (activeTargets) executing = activeTargets.has(edge.to) || activeTargets.has(to.id);
            else if (!templatesWithWorkerTargetEdges.has(from.id)) executing = workers.some((worker) => worker.status === 'generating') && !rawTo?.frozen;
          }
        }
        if (executing) {
          activeEdgeIds.add(edge.id);
          activeNodeIds.add(from.id);
          activeNodeIds.add(to.id);
          targetsWithActiveWriter.add(to.id);
        }
      }
      const directGeneratingIds = new Set();
      for (const node of shownNodes) {
        if (node.type === 'agent') continue;
        const running = node.status === 'generating' || folderHasGenerating(node.id, (member) => member.type !== 'agent');
        if (running && !targetsWithActiveWriter.has(node.id)) directGeneratingIds.add(node.id);
      }
      if (directGeneratingIds.size > 0) {
        for (const { edge, from, to } of resolvedEdges) {
          if (!directGeneratingIds.has(to.id)) continue;
          if (edge.role === 'skill' || edge.role === 'feedback' || edge.role === 'target') continue;
          activeEdgeIds.add(edge.id);
          activeNodeIds.add(from.id);
          activeNodeIds.add(to.id);
        }
        for (const id of directGeneratingIds) activeNodeIds.add(id);
      }
      for (const node of shownNodes) {
        if (node.type !== 'agent') continue;
        const workers = workersByTemplate.get(node.id) || [];
        const agentRunning = node.status === 'generating' || workers.some((worker) => worker.status === 'generating');
        if (!agentRunning || activeNodeIds.has(node.id)) continue;
        activeNodeIds.add(node.id);
        for (const { edge, from, to } of resolvedEdges) {
          if (to.id !== node.id || edge.role === 'skill' || edge.role === 'feedback') continue;
          activeEdgeIds.add(edge.id);
          activeNodeIds.add(from.id);
        }
      }
      const contextNodeIds = new Set();
      const contextEdgeIds = new Set();
      if (activeNodeIds.size > 0) {
        for (const { edge, from, to } of resolvedEdges) {
          if (edge.role === 'skill' || from.type === 'skill' || to.type === 'skill') continue;
          const fromActive = activeNodeIds.has(from.id);
          const toActive = activeNodeIds.has(to.id);
          if (fromActive && toActive) {
            if (!activeEdgeIds.has(edge.id)) contextEdgeIds.add(edge.id);
            continue;
          }
          if (toActive && !fromActive) {
            if (edge.role === 'target') continue;
            contextNodeIds.add(from.id);
            contextEdgeIds.add(edge.id);
            continue;
          }
          if (fromActive && !toActive) {
            if (edge.role === 'target') continue;
            contextNodeIds.add(to.id);
            contextEdgeIds.add(edge.id);
          }
        }
      }
      const nodeTypes = options.nodeTypes;
      const measuredSizes = options.measuredSizes;
      const measureBox = (id) => {
        const node = nodesById.get(id);
        if (!node) return null;
        const measured = measuredSizes?.get?.(id);
        const fallback = nodeSize(node, nodeTypes);
        const width = Math.max(measured?.width || 0, fallback.width);
        const height = Math.max(measured?.height || 0, fallback.height);
        return { minX: node.x, minY: node.y, maxX: node.x + width, maxY: node.y + height };
      };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of activeNodeIds) {
        const box = measureBox(id);
        if (!box) continue;
        minX = Math.min(minX, box.minX);
        minY = Math.min(minY, box.minY);
        maxX = Math.max(maxX, box.maxX);
        maxY = Math.max(maxY, box.maxY);
      }
      const bounds = Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
      let contextBounds = bounds ? { ...bounds } : null;
      if (contextBounds && contextNodeIds.size > 0) {
        const reachX = Math.max(760, (bounds.maxX - bounds.minX) * 1.15);
        const reachY = Math.max(540, (bounds.maxY - bounds.minY) * 1.15);
        for (const id of contextNodeIds) {
          const node = nodesById.get(id);
          if (!node || node.status === 'skipped') continue;
          const box = measureBox(id);
          if (!box) continue;
          const gapX = box.maxX < bounds.minX ? bounds.minX - box.maxX : box.minX > bounds.maxX ? box.minX - bounds.maxX : 0;
          const gapY = box.maxY < bounds.minY ? bounds.minY - box.maxY : box.minY > bounds.maxY ? box.minY - bounds.maxY : 0;
          if (gapX <= reachX && gapY <= reachY) {
            contextBounds.minX = Math.min(contextBounds.minX, box.minX);
            contextBounds.minY = Math.min(contextBounds.minY, box.minY);
            contextBounds.maxX = Math.max(contextBounds.maxX, box.maxX);
            contextBounds.maxY = Math.max(contextBounds.maxY, box.maxY);
          }
        }
      }
      const sortedNodes = [...activeNodeIds].sort();
      const sortedEdges = [...activeEdgeIds].sort();
      const sortedContextNodes = [...contextNodeIds].sort();
      const sortedContextEdges = [...contextEdgeIds].sort();
      return {
        activeNodeIds,
        activeEdgeIds,
        contextNodeIds,
        contextEdgeIds,
        activeNodeCount: activeNodeIds.size,
        activeEdgeCount: activeEdgeIds.size,
        contextNodeCount: contextNodeIds.size,
        contextEdgeCount: contextEdgeIds.size,
        signature: sortedNodes.length
          ? `${sortedNodes.join(',')}|${sortedEdges.join(',')}|${sortedContextNodes.join(',')}|${sortedContextEdges.join(',')}`
          : '',
        bounds,
        contextBounds,
      };
    }

    function fitBoxInRect(bounds, area, options = {}) {
      const usableW = Math.max(160, area.right - area.left);
      const usableH = Math.max(120, area.bottom - area.top);
      const padX = Math.min(options.paddingX ?? 76, Math.max(24, usableW * 0.12));
      const padY = Math.min(options.paddingY ?? 68, Math.max(24, usableH * 0.14));
      const minZoom = options.minZoom ?? 0.12;
      const maxZoom = options.maxZoom ?? 1.08;
      const spanW = Math.max(280, bounds.maxX - bounds.minX);
      const spanH = Math.max(140, bounds.maxY - bounds.minY);
      const rawZoom = Math.min((usableW - padX * 2) / spanW, (usableH - padY * 2) / spanH);
      const zoom = Number(Math.min(maxZoom, Math.max(minZoom, rawZoom)).toFixed(4));
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;
      return {
        zoom,
        x: (area.left + area.right) / 2 - centerX * zoom,
        y: (area.top + area.bottom) / 2 - centerY * zoom,
      };
    }

    function boxesIntersect(a, b, margin = 0) {
      return a.left < b.right + margin && a.right > b.left - margin && a.top < b.bottom + margin && a.bottom > b.top - margin;
    }

    function focusViewport(bounds, rect, options = {}) {
      if (!bounds || !rect || rect.width <= 0 || rect.height <= 0) return null;
      const insetLeft = Math.max(0, options.insetLeft || 0);
      const insetTop = Math.max(0, options.insetTop || 0);
      const insetRight = Math.max(0, options.insetRight || 0);
      const insetBottom = Math.max(0, options.insetBottom || 0);
      const safe = {
        left: insetLeft,
        top: insetTop,
        right: Math.max(insetLeft + 160, rect.width - insetRight),
        bottom: Math.max(insetTop + 120, rect.height - insetBottom),
      };
      let view = fitBoxInRect(bounds, safe, options);
      const avoidRects = Array.isArray(options.avoidRects)
        ? options.avoidRects.filter((item) => item && Number.isFinite(item.left) && Number.isFinite(item.top) && Number.isFinite(item.right) && Number.isFinite(item.bottom) && item.right > item.left && item.bottom > item.top)
        : [];
      if (!avoidRects.length) return view;
      const margin = options.avoidMargin ?? 14;
      const projected = (candidate) => ({
        left: bounds.minX * candidate.zoom + candidate.x,
        top: bounds.minY * candidate.zoom + candidate.y,
        right: bounds.maxX * candidate.zoom + candidate.x,
        bottom: bounds.maxY * candidate.zoom + candidate.y,
      });
      const safePad = 16;
      for (const obstacle of avoidRects) {
        const box = projected(view);
        if (!boxesIntersect(box, obstacle, margin)) continue;
        const shiftUp = box.bottom - (obstacle.top - margin);
        const shiftRight = (obstacle.right + margin) - box.left;
        const canShiftUp = shiftUp > 0 && (box.top - shiftUp) >= safe.top + safePad;
        const canShiftRight = shiftRight > 0 && (box.right + shiftRight) <= safe.right - safePad;
        if (canShiftUp && (!canShiftRight || shiftUp <= shiftRight)) {
          view = { ...view, y: view.y - shiftUp };
          continue;
        }
        if (canShiftRight) {
          view = { ...view, x: view.x + shiftRight };
          continue;
        }
        const candidates = [];
        if (obstacle.top - margin - safe.top >= 180) {
          candidates.push(fitBoxInRect(bounds, { left: safe.left, top: safe.top, right: safe.right, bottom: obstacle.top - margin }, { ...options, paddingY: 28 }));
        }
        if (safe.right - (obstacle.right + margin) >= 240) {
          candidates.push(fitBoxInRect(bounds, { left: obstacle.right + margin, top: safe.top, right: safe.right, bottom: safe.bottom }, { ...options, paddingX: 32 }));
        }
        if (candidates.length) {
          candidates.sort((left, right) => right.zoom - left.zoom);
          view = candidates[0];
        }
      }
      return view;
    }

    function viewportNeedsMove(current, target, rect, options = {}) {
      if (!current || !target) return false;
      const z0 = Math.max(0.02, current.zoom || 1);
      const z1 = Math.max(0.02, target.zoom || 1);
      if (Math.abs(z1 - z0) / z0 > (options.zoomThreshold ?? 0.04)) return true;
      const cx = (rect?.width || 0) / 2;
      const cy = (rect?.height || 0) / 2;
      const wx0 = (cx - current.x) / z0;
      const wy0 = (cy - current.y) / z0;
      const wx1 = (cx - target.x) / z1;
      const wy1 = (cy - target.y) / z1;
      return Math.hypot((wx1 - wx0) * z1, (wy1 - wy0) * z1) > (options.shiftThreshold ?? 18);
    }

    function selectFocusViewport(activeFocus, rect, options = {}) {
      if (!activeFocus?.bounds) return null;
      const coreTarget = focusViewport(activeFocus.bounds, rect, options);
      if (!activeFocus.contextBounds) return coreTarget;
      const contextTarget = focusViewport(activeFocus.contextBounds, rect, options);
      if (!contextTarget) return coreTarget;
      const legibleFloor = options.legibleContextZoom ?? 0.42;
      if (contextTarget.zoom >= legibleFloor || !coreTarget) return contextTarget;
      return coreTarget.zoom > contextTarget.zoom ? coreTarget : contextTarget;
    }

    function selectFocusRenderSets(shownNodes, edges, activeFocus, options = {}) {
      const listNodes = Array.isArray(shownNodes) ? shownNodes : [];
      const listEdges = Array.isArray(edges) ? edges : [];
      if (!options.focusActive || !activeFocus?.activeNodeIds?.size) {
        return { nodes: listNodes, edges: listEdges, culledNodes: 0, culledEdges: 0 };
      }
      const transitionNodes = options.transitionNodeIds instanceof Set ? options.transitionNodeIds : new Set(options.transitionNodeIds || []);
      const transitionEdges = options.transitionEdgeIds instanceof Set ? options.transitionEdgeIds : new Set(options.transitionEdgeIds || []);
      const keepNodes = options.keepNodeIds instanceof Set ? options.keepNodeIds : new Set(options.keepNodeIds || []);
      const contextNodes = options.includeContext === false ? new Set() : (activeFocus.contextNodeIds instanceof Set ? activeFocus.contextNodeIds : new Set());
      const contextEdges = options.includeContext === false ? new Set() : (activeFocus.contextEdgeIds instanceof Set ? activeFocus.contextEdgeIds : new Set());
      const nodes = listNodes.filter((node) => activeFocus.activeNodeIds.has(node.id) || contextNodes.has(node.id) || transitionNodes.has(node.id) || keepNodes.has(node.id));
      const filteredEdges = listEdges.filter((item) => {
        const edgeId = item?.edge ? item.edge.id : item?.id;
        return activeFocus.activeEdgeIds.has(edgeId) || contextEdges.has(edgeId) || transitionEdges.has(edgeId);
      });
      return {
        nodes,
        edges: filteredEdges,
        culledNodes: Math.max(0, listNodes.length - nodes.length),
        culledEdges: Math.max(0, listEdges.length - filteredEdges.length),
      };
    }

    function PanelIcon({ size }) {
      return h('svg', { className: 'ait-icon', width: size || 16, height: size || 16, viewBox: '0 0 24 24', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 7, height: 5, rx: 1.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
        h('rect', { x: 14, y: 12, width: 7, height: 5, rx: 1.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M10 6.5h2.5c1.8 0 1.8 6 3.5 6H14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }));
    }

    return { createId, explain, rpc, uploadMedia, mainSessionId, canvasBinding, createSessionClient, contextDefaults, typeLabel, roleOptions, blankNode, reaches, defaultEdgeRole, wouldCreateCycle, nodeSize, overlaps, placeGenerated, placeAt, layoutNodes, layoutFolderMembers, estimateMediaProgress, progressLabel, waitingMedia, declaredGenerating, wideVideoCard, generatingUpstream, generatingUpstreamMap, visibleNodes, portPoint, curve, routeEdge, routeGraphEdges, mediaSrc, mergeMedia, adoptRemoteGraph, IOS_BEZIER, cubicBezierEase, iosEase, interpolateCameraView, cameraDurationMs, computeActiveFocus, focusViewport, selectFocusViewport, viewportNeedsMove, selectFocusRenderSets, PanelIcon };
  },
});
