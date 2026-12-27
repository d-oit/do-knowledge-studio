import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { render, screen, act } from "@testing-library/react"
import { WriterLeaseBanner } from "./writer-lease-banner"
import {
  setWriterLeaseStatusForTests,
  getWriterLeaseListenerCountForTests,
} from "@/lib/studio/writer-lease-session"

describe("WriterLeaseBanner", () => {
  beforeEach(() => {
    setWriterLeaseStatusForTests("not-required")
  })

  afterEach(() => {
    setWriterLeaseStatusForTests("not-required")
  })

  it("renders nothing when the lease is not required (encryption off)", () => {
    setWriterLeaseStatusForTests("not-required")
    const { container } = render(<WriterLeaseBanner />)
    expect(container.firstChild).toBeNull()
  })

  it("renders nothing when this tab holds the lease", () => {
    setWriterLeaseStatusForTests("held")
    const { container } = render(<WriterLeaseBanner />)
    expect(container.firstChild).toBeNull()
  })

  it("renders nothing while the lease is acquiring", () => {
    setWriterLeaseStatusForTests("acquiring")
    const { container } = render(<WriterLeaseBanner />)
    expect(container.firstChild).toBeNull()
  })

  it("shows the read-only banner when the lease is denied", () => {
    setWriterLeaseStatusForTests("denied")
    render(<WriterLeaseBanner />)
    const alert = screen.getByRole("alert")
    expect(alert).toBeInTheDocument()
    expect(screen.getByText(/read-only/i)).toBeInTheDocument()
    expect(screen.getByText(/another tab/i)).toBeInTheDocument()
    // PR Lens review: role="alert" implies aria-live="assertive" — an
    // explicit aria-live="polite" would override it and downgrade urgency.
    expect(alert).not.toHaveAttribute("aria-live", "polite")
  })

  it("shows the degraded warning when Web Locks are unavailable", () => {
    setWriterLeaseStatusForTests("degraded")
    render(<WriterLeaseBanner />)
    const status = screen.getByRole("status")
    expect(status).toBeInTheDocument()
    expect(screen.getByText(/cannot coordinate tabs/i)).toBeInTheDocument()
    // The status role uses polite live region (non-urgent).
    expect(status).toHaveAttribute("aria-live", "polite")
  })

  it("updates when the status changes via subscription", () => {
    setWriterLeaseStatusForTests("held")
    render(<WriterLeaseBanner />)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Simulate the lease being denied (another tab acquired it).
    act(() => {
      setWriterLeaseStatusForTests("denied")
    })
    expect(screen.getByRole("alert")).toBeInTheDocument()

    // Simulate the lease being released and re-acquired by this tab.
    act(() => {
      setWriterLeaseStatusForTests("held")
    })
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("unsubscribes on unmount (PR Lens review)", () => {
    setWriterLeaseStatusForTests("held")
    const beforeCount = getWriterLeaseListenerCountForTests()
    const { unmount } = render(<WriterLeaseBanner />)
    // The banner subscribes on mount — listener count increases by one.
    expect(getWriterLeaseListenerCountForTests()).toBe(beforeCount + 1)
    unmount()
    // PR Lens review: assert the listener was actually removed, not just
    // that no error was thrown.
    expect(getWriterLeaseListenerCountForTests()).toBe(beforeCount)
  })
})
