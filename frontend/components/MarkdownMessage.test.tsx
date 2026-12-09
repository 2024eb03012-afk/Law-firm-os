import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MarkdownMessage } from './MarkdownMessage'

describe('MarkdownMessage', () => {
  it('parses headings, tables, lists, and bold text instead of leaving raw stars or pipes', () => {
    const sample = [
      '# Case Summary: KL-2026-0001',
      '',
      '**This is a fictional test matter.**',
      '',
      '## Overview',
      '| Field | Detail |',
      '|---|---|',
      '| Client | Jordan Rivera |',
      '| Priority | **High** |',
      '',
      '## Main problems reported',
      '- The transmission slips',
      '- Check-engine light returns',
    ].join('\n')

    const { container } = render(<MarkdownMessage content={sample} />)
    expect(screen.getByRole('heading', { name: 'Case Summary: KL-2026-0001' })).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByText('Jordan Rivera')).toBeInTheDocument()
    expect(screen.getByText('The transmission slips')).toBeInTheDocument()
    expect(container.textContent).not.toContain('**')
    expect(container.textContent).not.toContain('|---|')
    expect(container.textContent).not.toContain('##')
  })
})
