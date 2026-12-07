import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXAM_MESSAGES_BUTTON_SPACE, ExamMessagesButton } from './ExamMessagesButton'
import { TOAST_SPACE_VAR } from '../../../hooks/useToastBottomSpace'

afterEach(() => {
  cleanup()
  document.documentElement.style.removeProperty(TOAST_SPACE_VAR)
})

describe('[UC-TOAST-004] botão "Mensagens" das telas da prova', () => {
  it('abre o histórico e, enquanto está na tela, a pilha de avisos sobe acima dele', async () => {
    const onClick = vi.fn()
    const view = render(<ExamMessagesButton onClick={onClick} />)
    const button = screen.getByRole('button', { name: 'Mensagens' })
    expect(button.className).toContain('fixed')
    expect(button.className).toContain('bottom-4')
    expect(document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)).toBe(EXAM_MESSAGES_BUTTON_SPACE)
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    view.unmount()
    expect(document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)).toBe('')
  })
})
