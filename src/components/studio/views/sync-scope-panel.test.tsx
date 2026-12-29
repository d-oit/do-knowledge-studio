import { describe, expect, it, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SyncScopePanel } from './sync-scope-panel'
import { useStudioStore } from '@/lib/studio/store'
import { DEFAULT_SYNC_SCOPE } from 'dks-core'

/** Resets the store to a known state before each test. */
const resetStore = () => {
  useStudioStore.getState().setSyncScope(DEFAULT_SYNC_SCOPE)
}

describe('SyncScopePanel', () => {
  beforeEach(() => {
    resetStore()
  })

  it('renders the scope title and description', () => {
    render(<SyncScopePanel roomActive={false} />)
    expect(screen.getByText('Sync scope')).toBeTruthy()
    expect(screen.getByText(/Choose what subset/)).toBeTruthy()
  })

  it('renders all three mode options', () => {
    render(<SyncScopePanel roomActive={false} />)
    expect(screen.getByRole('radio', { name: /Local only/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Selected/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Everything/ })).toBeTruthy()
  })

  it('shows "all" mode as active by default', () => {
    render(<SyncScopePanel roomActive={false} />)
    const allRadio = screen.getByRole('radio', { name: /Everything/ })
    expect(allRadio.getAttribute('aria-checked')).toBe('true')
  })

  it('switches to local-only mode on click', () => {
    render(<SyncScopePanel roomActive={false} />)
    const localOnlyRadio = screen.getByRole('radio', { name: /Local only/ })
    fireEvent.click(localOnlyRadio)
    expect(useStudioStore.getState().syncScope.mode).toBe('local-only')
  })

  it('switches to selected mode and shows entity picker', () => {
    render(<SyncScopePanel roomActive={false} />)
    const selectedRadio = screen.getByRole('radio', { name: /Selected/ })
    fireEvent.click(selectedRadio)
    expect(useStudioStore.getState().syncScope.mode).toBe('selected')
    // Picker toggle should be visible
    expect(screen.getByText(/Choose entities/)).toBeTruthy()
  })

  it('disables mode changes when room is active', () => {
    render(<SyncScopePanel roomActive={true} />)
    const localOnlyRadio = screen.getByRole('radio', { name: /Local only/ })
    expect(localOnlyRadio.hasAttribute('disabled')).toBe(true)
    // Notice should be visible
    expect(screen.getByText(/Leave the room/)).toBeTruthy()
  })

  it('shows room active notice when room is active', () => {
    render(<SyncScopePanel roomActive={true} />)
    expect(screen.getByText(/Leave the room to change the sync scope/)).toBeTruthy()
  })

  it('shows shared count badge', () => {
    render(<SyncScopePanel roomActive={false} />)
    // Default is "all" mode — the badge shows "N/N shared"
    const badge = screen.getByText(/\d+\/\d+ shared/)
    expect(badge).toBeTruthy()
  })
})
