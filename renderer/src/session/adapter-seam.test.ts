import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NormalizedEvent } from '@shared'
import { buildTree, initialState, sessionReducer } from './state'

/**
 * @shared 接缝回归（M1-4）。
 *
 * 堵一类风险：M1-3 的翻译层与 M0-5 的 reducer 各自对 @shared 契约做过字段级单测，
 * 但两侧"自认为符合契约"却可能悄悄分叉——拼起来才错位。这条缝两侧独立测都照不到。
 *
 * fixture 是**翻译层对真实录制流（2 子 agent）的真实输出**（renderer/src/session/__fixtures__/
 * claude-adapter-events.json，由 adapters/claude-code/translate.ts 生成），此处喂进真 reducer，
 * 断言建出正确派生树。归属树是本产品命根，值一个专门守卫。
 * fixture 随翻译层变化需重生成（见 M1-4 README）。
 */

const here = dirname(fileURLToPath(import.meta.url))
const events: NormalizedEvent[] = JSON.parse(
  readFileSync(join(here, '__fixtures__/claude-adapter-events.json'), 'utf8')
) as NormalizedEvent[]

describe('翻译层真实输出 → M0-5 reducer（接缝回归）', () => {
  const state = events.reduce((s, event) => sessionReducer(s, { kind: 'event', event }), initialState)

  it('建出主 agent 下挂 2 个子 agent 的派生树', () => {
    const tree = buildTree(state)
    expect(tree).toHaveLength(3)
    expect(tree[0]?.depth).toBe(0)
    expect(tree[0]?.lane.ref.isMain).toBe(true)
    const children = tree.filter((n) => n.depth === 1)
    expect(children).toHaveLength(2)
    expect(children.every((c) => c.lane.ref.name === 'general-purpose')).toBe(true)
  })

  it('两个子 agent 都以完成态收尾', () => {
    const tree = buildTree(state)
    const children = tree.filter((n) => n.depth === 1)
    expect(children.every((c) => c.lane.status === 'done')).toBe(true)
  })

  it('会话终态与上下文占用正确落地', () => {
    expect(state.result?.isError).toBe(false)
    expect(state.context).toBeDefined()
    expect((state.context?.pct ?? -1)).toBeGreaterThanOrEqual(0)
  })
})
