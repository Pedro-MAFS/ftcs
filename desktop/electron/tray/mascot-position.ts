import type { Point, Rectangle } from 'electron'

export const mascotSize = 72

export function mascotBounds({ x, y }: Point): Rectangle {
  return { x, y, width: mascotSize, height: mascotSize }
}

export function suggestionPanelBounds(icon: Rectangle, area: Rectangle, contentHeight: number): Rectangle {
  const width = Math.min(344, area.width)
  const wanted = Math.min(360, Math.max(76, Math.ceil(contentHeight)))
  const below = area.y + area.height - (icon.y + icon.height)
  const above = icon.y - area.y
  const down = below >= wanted || below >= above
  const height = Math.max(1, Math.min(wanted, down ? below : above))
  return {
    x: Math.max(area.x, Math.min(icon.x, area.x + area.width - width)),
    y: down ? icon.y + icon.height : icon.y - height,
    width, height,
  }
}

export function placeMascot(position: Point | undefined, areas: Rectangle[], fallback: Rectangle): Point {
  let area: Rectangle | undefined
  let bestOverlap = 0
  if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
    for (const display of areas) {
      const width = Math.min(position.x + mascotSize, display.x + display.width) - Math.max(position.x, display.x)
      const height = Math.min(position.y + mascotSize, display.y + display.height) - Math.max(position.y, display.y)
      const overlap = Math.max(0, width) * Math.max(0, height)
      if (overlap > bestOverlap) { bestOverlap = overlap; area = display }
    }
  }
  const target = area || fallback
  const x = area && position ? position.x : target.x + target.width - mascotSize - 16
  const y = area && position ? position.y : target.y + target.height - mascotSize - 16
  return {
    x: Math.max(target.x, Math.min(Math.round(x), target.x + target.width - mascotSize)),
    y: Math.max(target.y, Math.min(Math.round(y), target.y + target.height - mascotSize)),
  }
}
