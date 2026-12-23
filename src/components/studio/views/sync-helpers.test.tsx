import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const syncCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/sync')>()
  const overrides: Record<string, string> = {
    'sync.room.label': 'CATALOG ROOM',
    'sync.room.showQr': 'CATALOG SHOW QR',
    'sync.room.copyId': 'CATALOG COPY ROOM ID',
    'sync.room.resync': 'CATALOG RE-SYNC',
    'sync.room.leave': 'CATALOG LEAVE',
    'sync.room.idLabel': 'CATALOG ROOM ID',
    'sync.room.idPlaceholder': 'CATALOG ROOM ID PLACEHOLDER',
    'sync.room.join': 'CATALOG JOIN',
    'sync.room.passwordLabel': 'CATALOG ROOM PASSWORD',
    'sync.room.passwordPlaceholder': 'CATALOG PASSWORD PLACEHOLDER',
    'sync.room.passwordHelp': 'CATALOG PASSWORD HELP',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (syncCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})
import { generateRoomId, SyncStatusCard } from './sync-helpers'
import type { PeerInfo } from '@/lib/sync/discovery'

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}))

vi.mock('../qr-pairing', () => ({
  QRDisplay: ({ roomId }: { roomId: string }) => <div data-testid="qr-display">{roomId}</div>,
  QRScanner: ({ onScan }: { onScan: (roomId: string) => void }) => (
    <button data-testid="qr-scanner" onClick={() => onScan('scanned-room')}>Scan</button>
  ),
}))

const defaultProps = {
  status: 'disconnected' as const,
  roomId: 'room-123',
  inputRoomId: '',
  onInputChange: vi.fn(),
  inputPassword: '',
  onPasswordChange: vi.fn(),
  onJoin: vi.fn(),
  peerCount: 0,
  syncedEntities: 0,
  syncedClaims: 0,
  pairingMode: 'none' as const,
  onPairingModeChange: vi.fn(),
  discoveredPeers: [] as PeerInfo[],
  onResync: vi.fn(),
  onLeave: vi.fn(),
  onQrScan: vi.fn(),
}

describe('generateRoomId', () => {
  it('generates a 128-bit URL-safe id', () => {
    const id = generateRoomId()
    expect(id).toHaveLength(22)
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })

  it('generates unique ids across calls', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateRoomId()))
    expect(ids.size).toBe(50)
  })
})

describe('SyncStatusCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  /** No active room: the disconnected panel owns join/QR controls. */
  const disconnectedProps = { ...defaultProps, roomId: '' }

  it('distinguishes an active room from peer connections', () => {
    const activeRoomProps = { ...defaultProps, status: 'connected' as const, peerCount: 0 }
    const { rerender } = render(
      <SyncStatusCard {...activeRoomProps} syncedEntities={5} syncedClaims={3} />,
    )
    expect(screen.getByText('Room active')).toBeInTheDocument()
    expect(screen.queryByText('Peers connected')).not.toBeInTheDocument()
    expect(screen.getByTestId('synced-entities').textContent).toBe('5')
    expect(screen.getByTestId('synced-claims').textContent).toBe('3')

    rerender(<SyncStatusCard {...activeRoomProps} peerCount={2} />)
    expect(screen.getByText('Peers connected')).toBeInTheDocument()
  })

  it('renders Connecting status', () => {
    render(<SyncStatusCard {...defaultProps} status="connecting" />)
    expect(screen.getByText('Connecting')).toBeInTheDocument()
  })

  it('renders Error status', () => {
    render(<SyncStatusCard {...defaultProps} status="error" />)
    expect(screen.getByText('Error')).toBeInTheDocument()
  })

  it('renders Disconnected status with manual join controls', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByLabelText('Room ID')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument()
  })

  it('calls onJoin when entering text and pressing Enter', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    const input = screen.getByLabelText('Room ID')
    fireEvent.change(input, { target: { value: 'abc123' } })
    expect(defaultProps.onInputChange).toHaveBeenCalledWith('abc123')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(defaultProps.onJoin).toHaveBeenCalled()
  })

  it('renders the room password input masked and labelled', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    expect(screen.getByLabelText('Room password')).toHaveAttribute('type', 'password')
  })

  it('forwards room password changes', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    fireEvent.change(screen.getByLabelText('Room password'), { target: { value: 's3cret' } })
    expect(defaultProps.onPasswordChange).toHaveBeenCalledWith('s3cret')
  })

  it('joins on Enter from the password field and links its help text', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    const password = screen.getByLabelText('Room password')
    expect(password).toHaveAttribute('aria-describedby', 'sync-room-password-help')
    fireEvent.keyDown(password, { key: 'Enter' })
    expect(defaultProps.onJoin).toHaveBeenCalled()
  })

  it('toggles QR display mode', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show QR Code' }))
    expect(defaultProps.onPairingModeChange).toHaveBeenCalledWith('display')
  })

  it('toggles QR scan mode', () => {
    render(<SyncStatusCard {...disconnectedProps} />)
    fireEvent.click(screen.getByRole('button', { name: 'Scan QR Code' }))
    expect(defaultProps.onPairingModeChange).toHaveBeenCalledWith('scan')
  })

  it('shows QR display when pairingMode is display', () => {
    render(<SyncStatusCard {...disconnectedProps} pairingMode="display" />)
    expect(screen.getByTestId('qr-display')).toBeInTheDocument()
  })

  it('shows QR scanner when pairingMode is scan and forwards scanned room id', () => {
    render(<SyncStatusCard {...disconnectedProps} pairingMode="scan" />)
    fireEvent.click(screen.getByTestId('qr-scanner'))
    expect(defaultProps.onQrScan).toHaveBeenCalledWith('scanned-room')
  })

  it('shows discovered peers with capabilities', () => {
    const peers: PeerInfo[] = [
      { deviceId: 'dev-1', deviceName: 'Laptop', roomId: 'room-123', lastSeen: Date.now(), capabilities: ['read', 'write'] },
    ]
    render(<SyncStatusCard {...defaultProps} status="connected" discoveredPeers={peers} />)
    expect(screen.getByText('Laptop')).toBeInTheDocument()
    expect(screen.getByText('read, write')).toBeInTheDocument()
  })

  it('calls onResync and onLeave from connected state', () => {
    render(<SyncStatusCard {...defaultProps} status="connected" />)
    fireEvent.click(screen.getByRole('button', { name: /Re-sync/ }))
    expect(defaultProps.onResync).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Leave/ }))
    expect(defaultProps.onLeave).toHaveBeenCalled()
  })

  it('copies room id to clipboard', () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    render(<SyncStatusCard {...defaultProps} status="connected" />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy room ID' }))
    expect(writeText).toHaveBeenCalledWith('room-123')
  })

  it('reads room control copy from the sync catalog (plan 264 #21)', () => {
    syncCopySentinels.active = true
    try {
      render(<SyncStatusCard {...defaultProps} roomId="room-123" status="connected" />)
      expect(screen.getByText('CATALOG ROOM')).toBeInTheDocument()
      expect(screen.getByLabelText('CATALOG SHOW QR')).toBeInTheDocument()
      expect(screen.getByLabelText('CATALOG COPY ROOM ID')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /CATALOG RE-SYNC/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /CATALOG LEAVE/ })).toBeInTheDocument()
    } finally {
      syncCopySentinels.active = false
    }
  })

  it('reads the join form copy from the sync catalog (plan 264 #21)', () => {
    syncCopySentinels.active = true
    try {
      render(<SyncStatusCard {...defaultProps} roomId="" status="disconnected" />)
      expect(screen.getByLabelText('CATALOG ROOM ID')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('CATALOG ROOM ID PLACEHOLDER')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'CATALOG JOIN' })).toBeInTheDocument()
      expect(screen.getByLabelText('CATALOG ROOM PASSWORD')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('CATALOG PASSWORD PLACEHOLDER')).toBeInTheDocument()
      expect(screen.getByText('CATALOG PASSWORD HELP')).toBeInTheDocument()
    } finally {
      syncCopySentinels.active = false
    }
  })
})
