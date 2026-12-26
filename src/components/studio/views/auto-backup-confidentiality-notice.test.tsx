import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AutoBackupConfidentialityNotice } from './auto-backup-confidentiality-notice'

describe('AutoBackupConfidentialityNotice', () => {
  const noop = () => undefined

  it('shows the standard unencrypted warning when at-rest is off', () => {
    render(
      <AutoBackupConfidentialityNotice
        atRestEnabled={false}
        acknowledged={false}
        onAcknowledge={noop}
        onOpenEncryptedExport={noop}
      />,
    )
    expect(screen.getByRole('note')).toBeInTheDocument()
    expect(screen.getByText(/written unencrypted/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('requires explicit acknowledgment when at-rest is on and not acknowledged', () => {
    const onAcknowledge = vi.fn()
    render(
      <AutoBackupConfidentialityNotice
        atRestEnabled={true}
        acknowledged={false}
        onAcknowledge={onAcknowledge}
        onOpenEncryptedExport={noop}
      />,
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(/Workspace encryption is on/i)).toBeInTheDocument()
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).toBeInTheDocument()
    expect(checkbox).not.toBeChecked()
    fireEvent.click(checkbox)
    expect(onAcknowledge).toHaveBeenCalledTimes(1)
  })

  it('shows a persistent reminder when at-rest is on and acknowledged', () => {
    render(
      <AutoBackupConfidentialityNotice
        atRestEnabled={true}
        acknowledged={true}
        onAcknowledge={noop}
        onOpenEncryptedExport={noop}
      />,
    )
    expect(screen.getByRole('note')).toBeInTheDocument()
    expect(screen.getByText(/written unencrypted, even though/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('offers the encrypted export link in all states', () => {
    const onOpen = vi.fn()
    render(
      <AutoBackupConfidentialityNotice
        atRestEnabled={true}
        acknowledged={false}
        onAcknowledge={noop}
        onOpenEncryptedExport={onOpen}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /encrypted export/i }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
