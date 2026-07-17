import { useEffect, useState } from 'react'
import type { QuestionAskedEvent } from '@shared'

/**
 * 提问浮层（PRD §8.4，AskUserQuestion）。
 * 本期提问一律来自主 agent —— 平台不支持子 agent 提问，故这里不做来源归位，
 * 只标出提问者。子 agent 的可见性由 teams 面板承担。
 */
export function QuestionOverlay({
  question,
  askedBy,
  onAnswer
}: {
  question: QuestionAskedEvent
  /** 提问者的展示名。 */
  askedBy: string
  onAnswer: (selection: string[]) => void
}): JSX.Element {
  const [picked, setPicked] = useState<string[]>([])

  // 换一道题就清空上一题的勾选。
  useEffect(() => setPicked([]), [question.questionId])

  const toggle = (label: string): void => {
    setPicked((prev) => {
      if (prev.includes(label)) return prev.filter((item) => item !== label)
      // 单选题选新的顶掉旧的。
      return question.multiSelect ? [...prev, label] : [label]
    })
  }

  return (
    <div className="overlay-backdrop">
      <div className="overlay" role="dialog" aria-modal="true" aria-label={question.header ?? '提问'}>
        <div className="overlay-head">
          <span className="overlay-title">{question.header ?? '提问'}</span>
          <span className="overlay-sep">·</span>
          <span className="overlay-origin">
            asked by <strong>{askedBy}</strong>
          </span>
        </div>

        <div className="overlay-desc">{question.question}</div>

        <div className="question-options">
          {question.options.map((option) => (
            <label key={option.label} className="question-option" data-picked={picked.includes(option.label)}>
              <input
                type={question.multiSelect ? 'checkbox' : 'radio'}
                name={question.questionId}
                checked={picked.includes(option.label)}
                onChange={() => toggle(option.label)}
              />
              <span className="question-label">{option.label}</span>
              {option.description && <span className="question-desc">{option.description}</span>}
            </label>
          ))}
        </div>

        <div className="overlay-options">
          <button
            className="overlay-option"
            data-decision="allow_once"
            // 一个都没选就提交等于没回答，agent 只能瞎猜 —— 禁掉。
            disabled={picked.length === 0}
            onClick={() => onAnswer(picked)}
          >
            提交{question.multiSelect && picked.length > 0 ? `（${picked.length} 项）` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}
