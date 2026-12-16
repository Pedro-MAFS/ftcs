export interface HorizontalWheelInput {
  deltaX: number
  deltaY: number
  deltaMode?: number
  ctrlKey?: boolean
  scrollWidth: number
  clientWidth: number
}

const LINE_HEIGHT_PX = 24

/**
 * 将横向滚动容器上的纵向鼠标滚轮事件转换为水平滚动像素增量。
 * 返回 null 表示不应拦截（例如未溢出、正在缩放、或本来就是横向触控板滚动）。
 */
export function resolveHorizontalWheelDelta(input: HorizontalWheelInput): number | null {
  if (input.ctrlKey) return null
  if (input.scrollWidth <= input.clientWidth + 1) return null
  if (input.deltaY === 0) return null
  if (Math.abs(input.deltaX) >= Math.abs(input.deltaY)) return null

  const mode = input.deltaMode ?? 0
  if (mode === 1) return input.deltaY * LINE_HEIGHT_PX
  if (mode === 2) return input.deltaY * input.clientWidth
  return input.deltaY
}
