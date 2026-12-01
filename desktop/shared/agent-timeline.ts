import type { AgentSubagent } from '../electron/opencode/subagent-timeline'

/** 单一时间线条目：保证界面按发生顺序阅读 */
export type AgentTimelineItem = {
  id: string
  kind: 'user' | 'system' | 'assistant' | 'reasoning' | 'tool' | 'error'
  time: string
  title: string
  body: string
  /** tool 状态 */
  status?: 'running' | 'done' | 'error'
  /** 默认折叠长内容（如完整用户指令） */
  collapsed?: boolean
  /** task 工具对应的子会话。步骤不进主时间线。 */
  subagent?: AgentSubagent
}
