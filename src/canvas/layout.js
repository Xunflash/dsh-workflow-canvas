export function nodeSize(node, definitions = []) {
  const definition = Array.isArray(definitions) ? definitions.find((item) => item?.id === node?.type) : null
  const hasMediaView = Boolean(definition?.card?.fields?.some((field) => field.display === 'media'))
  if (hasMediaView || node?.media?.kind === 'video') return { width: 320, height: 280 }
  if (node?.type === 'skill') return { width: 280, height: 64 }
  if (node?.type === 'lead') return { width: 280, height: 112 }
  if (node?.type === 'folder') return { width: 280, height: 148 }
  if (node?.type === 'team') return { width: 280, height: 176 }
  if (node?.type === 'record') return { width: 280, height: 172 }
  if (node?.media || (Array.isArray(node?.images) && node.images.length)) return { width: 280, height: 264 }
  if (definition?.card || node?.type === 'agent') return { width: 280, height: 252 }
  return { width: 280, height: 216 }
}

function laneOrder(node) {
  if (node.type === 'lead') return 0
  if (node.type === 'team') return 3
  if (node.type === 'skill') return 4
  if (node.type === 'agent') return 2
  return 1
}

function columnWidth(items, sizeOf) {
  return Math.max(...items.map((node) => sizeOf(node).width))
}

function columnGap(items, next, edges) {
  if (!next) return 120
  const targets = new Set(next.map((node) => node.id))
  const sources = new Set(items.map((node) => node.id))
  const forward = edges.filter((edge) => edge.role !== 'feedback' && sources.has(edge.from) && targets.has(edge.to))
  return forward.length > 0 && forward.every((edge) => edge.role === 'target') ? 72 : 120
}

function stackedHeight(items, sizeOf) {
  let height = 0
  for (const node of items) height += sizeOf(node).height + 48
  return items.length ? height - 48 : 0
}

function primaryFolder(items) {
  const counts = new Map()
  for (const node of items) {
    const id = String(node.folderId || '')
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  let best = ''
  let bestCount = -1
  for (const [id, count] of counts) {
    if (count > bestCount || (count === bestCount && id < best)) {
      best = id
      bestCount = count
    }
  }
  return best
}

function hasTargetEdgeBetween(left, right, edges) {
  if (!left?.length || !right?.length || !Array.isArray(edges) || !edges.length) return false
  const sources = new Set(left.map((node) => node.id))
  const targets = new Set(right.map((node) => node.id))
  return edges.some((edge) => edge.role === 'target' && sources.has(edge.from) && targets.has(edge.to))
}

function groupTargetUnits(columns, edges) {
  const units = []
  for (const column of columns) {
    const last = units.at(-1)
    if (last && hasTargetEdgeBetween(last.at(-1), column, edges)) last.push(column)
    else units.push([column])
  }
  return units
}

function splitUnits(columns, edges, maximum) {
  if (columns.length <= maximum) return [columns]
  const units = groupTargetUnits(columns, edges)
  const parts = Math.ceil(columns.length / maximum)
  const target = Math.ceil(columns.length / parts)
  const chunks = []
  let current = []
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index]
    const remaining = units.slice(index).reduce((sum, item) => sum + item.length, 0)
    const exceedsMax = current.length > 0 && current.length + unit.length > maximum
    const exceedsTarget = current.length > 0 && current.length + unit.length > target && remaining > maximum - current.length
    if (exceedsMax || (exceedsTarget && Math.abs(current.length - target) <= Math.abs(current.length + unit.length - target))) {
      chunks.push(current)
      current = []
    }
    current.push(...unit)
  }
  if (current.length) chunks.push(current)
  return chunks
}

function targetBandColumns(ordered) {
  if (ordered.length <= 14) return 6
  return Math.min(10, Math.max(6, Math.ceil(Math.sqrt(ordered.length * 2.5))))
}

function bandColumns(ordered, edges = [], maximum = targetBandColumns(ordered)) {
  const groups = []
  for (const column of ordered) {
    const folder = primaryFolder(column)
    const last = groups.at(-1)
    if (last && (last.folder === folder || hasTargetEdgeBetween(last.columns.at(-1), column, edges))) last.columns.push(column)
    else groups.push({ folder, columns: [column] })
  }
  const bands = []
  let current = []
  for (const group of groups) {
    for (const chunk of splitUnits(group.columns, edges, maximum)) {
      if (current.length && current.length + chunk.length > maximum) {
        bands.push(current)
        current = []
      }
      current.push(...chunk)
    }
  }
  if (current.length) bands.push(current)
  return bands
}

function shouldWrapBands(ordered, folders, edges, sizeOf) {
  if (ordered.length < 8) return false
  let spanX = 0
  let content = 0
  for (let index = 0; index < ordered.length; index += 1) {
    spanX += columnWidth(ordered[index], sizeOf)
    if (index + 1 < ordered.length) spanX += columnGap(ordered[index], ordered[index + 1], edges)
    content = Math.max(content, stackedHeight(ordered[index], sizeOf))
  }
  const top = folders.length ? 276 : 80
  return spanX / Math.max(1, top + content - 80) > 3
}

function pairCrossings(a, b, neighbours, positions) {
  const aSlots = [...neighbours.get(a.id)].map((id) => positions.get(id)).filter(Number.isFinite)
  const bSlots = [...neighbours.get(b.id)].map((id) => positions.get(id)).filter(Number.isFinite)
  let count = 0
  for (const x of aSlots) for (const y of bSlots) if (x > y) count += 1
  return count
}

function reduceColumnCrossings(ordered, primaryParents, primaryChildren, parents, children, compare) {
  const positions = new Map()
  const remember = () => ordered.forEach((items) => items.forEach((node, index) => positions.set(node.id, index)))
  remember()
  for (let sweep = 0; sweep < 10; sweep += 1) {
    const backward = sweep % 2 === 1
    const primary = backward ? primaryChildren : primaryParents
    const fallback = backward ? children : parents
    const traversal = backward ? [...ordered].reverse() : ordered
    for (const items of traversal) {
      if (items.length < 2) continue
      const center = (node) => {
        const direct = [...primary.get(node.id)].map((id) => positions.get(id)).filter(Number.isFinite)
        if (direct.length) return direct.reduce((sum, slot) => sum + slot, 0) / direct.length
        const any = [...fallback.get(node.id)].map((id) => positions.get(id)).filter(Number.isFinite)
        if (any.length) return any.reduce((sum, slot) => sum + slot, 0) / any.length
        return positions.get(node.id) + 0.25
      }
      items.sort((left, right) => String(left.folderId || '').localeCompare(String(right.folderId || ''))
        || Number(left.type === 'skill') - Number(right.type === 'skill')
        || center(left) - center(right)
        || compare(left, right))
      for (let i = 0; i < items.length - 1; i += 1) {
        const left = items[i]
        const right = items[i + 1]
        if (String(left.folderId || '') !== String(right.folderId || '') || (left.type === 'skill') !== (right.type === 'skill')) continue
        const before = pairCrossings(left, right, primary, positions)
        const after = pairCrossings(right, left, primary, positions)
        if (after < before) {
          items[i] = right
          items[i + 1] = left
        }
      }
      remember()
    }
  }
}

function centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf) {
  for (let column = columns.length - 2; column >= 0; column -= 1) {
    const items = columns[column]
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const node = items[index]
      if (node.type === 'skill') continue
      const primaryKids = [...primaryChildren.get(node.id)].map((id) => byId.get(id)).filter((child) => child && bandIds.has(child.id))
      const kids = primaryKids.length ? primaryKids : [...children.get(node.id)].map((id) => byId.get(id)).filter((child) => child && bandIds.has(child.id))
      if (!kids.length) continue
      if (kids.length === 1 && primaryParents.get(kids[0].id)?.size > 1 && primaryParents.get(node.id)?.size > 0) continue
      const height = sizeOf(node).height
      const minChild = Math.min(...kids.map((child) => child.y))
      const maxChild = Math.max(...kids.map((child) => child.y + sizeOf(child).height))
      const desired = Math.round((minChild + maxChild) / 2 - height / 2)
      const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY
      const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity
      if (desired >= lower && desired <= upper) node.y = desired
      else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper)
      else if (desired < lower && lower <= upper) node.y = lower
    }
  }
}

function centerColumnForward(columns, originY, bandIds, primaryParents, parents, byId, sizeOf) {
  for (let column = 1; column < columns.length; column += 1) {
    const items = columns[column]
    for (let index = 0; index < items.length; index += 1) {
      const node = items[index]
      if (node.type === 'skill') continue
      const primarySrc = [...primaryParents.get(node.id)].map((id) => byId.get(id)).filter((src) => src && bandIds.has(src.id))
      const srcs = primarySrc.length ? primarySrc : [...parents.get(node.id)].map((id) => byId.get(id)).filter((src) => src && bandIds.has(src.id))
      if (!srcs.length) continue
      const height = sizeOf(node).height
      const minSrc = Math.min(...srcs.map((src) => src.y))
      const maxSrc = Math.max(...srcs.map((src) => src.y + sizeOf(src).height))
      const desired = Math.round((minSrc + maxSrc) / 2 - height / 2)
      const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY
      const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity
      if (desired >= lower && desired <= upper) node.y = desired
      else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper)
      else if (desired < lower && lower <= upper) node.y = lower
    }
  }
}

function alignTargetPairs(columns, originY, bandIds, edges, byId, sizeOf) {
  const writerOf = new Map()
  for (const edge of edges) {
    if (edge.role === 'target' && bandIds.has(edge.from) && bandIds.has(edge.to) && !writerOf.has(edge.to)) {
      writerOf.set(edge.to, edge.from)
    }
  }
  for (let column = 1; column < columns.length; column += 1) {
    const items = columns[column]
    for (let index = 0; index < items.length; index += 1) {
      const node = items[index]
      const writerId = writerOf.get(node.id)
      const writer = writerId ? byId.get(writerId) : null
      if (!writer) continue
      const height = sizeOf(node).height
      const desired = Math.round(writer.y + sizeOf(writer).height / 2 - height / 2)
      const lower = index > 0 ? items[index - 1].y + sizeOf(items[index - 1]).height + 48 : originY
      const upper = index + 1 < items.length ? items[index + 1].y - height - 48 : Infinity
      if (desired >= lower && desired <= upper) node.y = desired
      else if (desired > lower && upper >= lower) node.y = Math.min(desired, upper)
      else if (desired < lower && lower <= upper) node.y = lower
    }
  }
}

function placeBand(columns, originX, originY, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf) {
  const bandIds = new Set(columns.flat().map((node) => node.id))
  let left = originX
  const placedIds = new Set()
  for (let column = 0; column < columns.length; column += 1) {
    const items = columns[column]
    let top = originY
    for (const node of items) {
      const primarySrc = [...primaryParents.get(node.id)].filter((id) => bandIds.has(id) && placedIds.has(id)).map((id) => byId.get(id))
      const sources = primarySrc.length
        ? primarySrc
        : [...parents.get(node.id)].filter((id) => bandIds.has(id) && placedIds.has(id)).map((id) => byId.get(id))
      const height = sizeOf(node).height
      const center = sources.length
        ? sources.reduce((sum, source) => sum + source.y + sizeOf(source).height / 2, 0) / sources.length - height / 2
        : top
      node.x = Math.round(left)
      node.y = Math.round(Math.max(top, center))
      top = node.y + height + 48
      placedIds.add(node.id)
    }
    left += columnWidth(items, sizeOf) + columnGap(items, columns[column + 1], edges)
  }
  centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf)
  centerColumnForward(columns, originY, bandIds, primaryParents, parents, byId, sizeOf)
  centerColumnBackward(columns, originY, bandIds, primaryParents, primaryChildren, children, byId, sizeOf)
  alignTargetPairs(columns, originY, bandIds, edges, byId, sizeOf)
  let minY = Infinity
  for (const items of columns) for (const node of items) minY = Math.min(minY, node.y)
  if (Number.isFinite(minY) && minY > originY) {
    const shift = minY - originY
    for (const items of columns) for (const node of items) node.y -= shift
  }
  let bottom = originY
  for (const items of columns) for (const node of items) bottom = Math.max(bottom, node.y + sizeOf(node).height)
  return bottom
}

function folderGridHeight(count, sizeOf, maxPerRow = 6) {
  if (!count) return 0
  const rows = Math.ceil(count / maxPerRow)
  const height = sizeOf({ type: 'folder' }).height
  return rows * height + (rows - 1) * 36
}

function placeFolderRow(folders, members, sizeOf, folderY, maxPerRow = 6) {
  const anchors = folders.map((folder) => {
    const owned = members.filter((item) => item.folderId === folder.id)
    const desiredX = owned.length ? Math.min(...owned.map((item) => item.x)) : Infinity
    return { folder, hasMembers: owned.length > 0, desiredX }
  }).sort((left, right) => Number(!left.hasMembers) - Number(!right.hasMembers) || left.desiredX - right.desiredX || String(left.folder.id).localeCompare(String(right.folder.id)))
  if (anchors.length > maxPerRow) {
    const size = sizeOf({ type: 'folder' })
    const stepX = size.width + 48
    const stepY = size.height + 36
    anchors.forEach(({ folder }, index) => {
      folder.x = 80 + (index % maxPerRow) * stepX
      folder.y = folderY + Math.floor(index / maxPerRow) * stepY
    })
    return
  }
  let folderCursor = 80
  for (const { folder, hasMembers, desiredX } of anchors) {
    const x = Math.round(hasMembers ? Math.max(folderCursor, desiredX) : folderCursor)
    folder.x = x
    folder.y = folderY
    folderCursor = x + sizeOf(folder).width + 48
  }
}

export function layoutGraph(nodes, edges = [], definitions = [], measuredSizes = null) {
  const list = nodes.map((node) => ({ ...node }))
  const sizeOf = (node) => {
    const est = nodeSize(node, definitions)
    const measured = measuredSizes && typeof measuredSizes.get === 'function' ? measuredSizes.get(node.id) : null
    if (!measured) return est
    const isVideo = est.width === 360
    const maxH = isVideo ? 380 : 296
    return {
      width: Math.max(est.width, Math.ceil(measured.width || 0)),
      height: Math.min(maxH, Math.max(est.height, Math.ceil(measured.height || 0))),
    }
  }
  const active = list.filter((node) => node.type !== 'folder' && !node.templateId)
  const byId = new Map(active.map((node) => [node.id, node]))
  const parents = new Map(active.map((node) => [node.id, new Set()]))
  const children = new Map(active.map((node) => [node.id, new Set()]))
  const primaryParents = new Map(active.map((node) => [node.id, new Set()]))
  const primaryChildren = new Map(active.map((node) => [node.id, new Set()]))
  const writes = new Set(edges.filter((edge) => edge.role === 'target').map((edge) => `${edge.to}:${edge.from}`))
  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to) || edge.role === 'feedback' || writes.has(`${edge.from}:${edge.to}`)) continue
    parents.get(edge.to).add(edge.from)
    children.get(edge.from).add(edge.to)
    if (edge.role !== 'skill' && byId.get(edge.from)?.type !== 'skill') {
      primaryParents.get(edge.to).add(edge.from)
      primaryChildren.get(edge.from).add(edge.to)
    }
  }
  const compare = (left, right) => String(left.folderId || '').localeCompare(String(right.folderId || ''))
    || (laneOrder(left) - laneOrder(right))
    || String(left.id).localeCompare(String(right.id))
  const pending = new Map([...parents].map(([id, sources]) => [id, sources.size]))
  const queue = active.filter((node) => !pending.get(node.id)).sort(compare).map((node) => node.id)
  const ranks = new Map(queue.map((id) => [id, 0]))
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index]
    for (const child of children.get(id)) {
      ranks.set(child, Math.max(ranks.get(child) || 0, (ranks.get(id) || 0) + 1))
      pending.set(child, pending.get(child) - 1)
      if (!pending.get(child)) queue.push(child)
    }
  }
  for (const node of active) if (!ranks.has(node.id)) ranks.set(node.id, 0)
  for (const node of active) {
    if (parents.get(node.id).size > 0) continue
    const targets = [...children.get(node.id)]
    if (!targets.length) continue
    const minTargetRank = Math.min(...targets.map((id) => ranks.get(id) || 0))
    if (minTargetRank > 1) ranks.set(node.id, minTargetRank - 1)
  }
  const columns = new Map()
  for (const node of active) {
    const rank = ranks.get(node.id) || 0
    if (!columns.has(rank)) columns.set(rank, [])
    columns.get(rank).push(node)
  }
  const ordered = [...columns].sort(([left], [right]) => left - right).map(([, items]) => items.sort(compare))
  reduceColumnCrossings(ordered, primaryParents, primaryChildren, parents, children, compare)
  const folders = list.filter((node) => node.type === 'folder')
  if (shouldWrapBands(ordered, folders, edges, sizeOf)) {
    const bands = bandColumns(ordered, edges)
    const folderBand = new Map()
    for (let index = 0; index < bands.length; index += 1) {
      for (const column of bands[index]) for (const node of column) if (node.folderId && !folderBand.has(node.folderId)) folderBand.set(node.folderId, index)
    }
    let cursor = 80
    for (let index = 0; index < bands.length; index += 1) {
      const band = bands[index]
      const bandFolders = folders.filter((folder) => (folderBand.get(folder.id) ?? 0) === index)
      const originY = bandFolders.length ? cursor + folderGridHeight(bandFolders.length, sizeOf) + 48 : cursor
      const bottom = placeBand(band, 80, originY, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf)
      if (bandFolders.length) placeFolderRow(bandFolders, band.flat(), sizeOf, cursor)
      cursor = bottom + 156
    }
  } else {
    const contentTop = folders.length ? 80 + folderGridHeight(folders.length, sizeOf) + 48 : 80
    placeBand(ordered, 80, contentTop, primaryParents, primaryChildren, parents, children, byId, edges, sizeOf)
    if (folders.length) placeFolderRow(folders, active, sizeOf, 80)
  }
  for (const node of list.filter((item) => item.templateId)) {
    const owner = byId.get(node.templateId)
    if (owner) Object.assign(node, { x: owner.x, y: owner.y })
  }
  return list
}

export function separateNodes(nodes, definitions = []) {
  const placed = []
  for (const node of nodes) {
    if (node.templateId) continue
    const size = nodeSize(node, definitions)
    const column = placed.filter((other) => node.x < other.x + other.width + 32 && node.x + size.width + 32 > other.x).sort((left, right) => left.y - right.y)
    for (const other of column) if (node.y < other.y + other.height + 32 && node.y + size.height + 32 > other.y) node.y = other.y + other.height + 32
    placed.push({ x: node.x, y: node.y, ...size })
  }
  return nodes
}
