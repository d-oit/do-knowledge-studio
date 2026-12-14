import { test, expect } from '@playwright/test'
import { navClick } from './helpers/navigation'

/**
 * Graph queries (#1058): path finding, filters, and saved views.
 *
 * The seed corpus links `TRIZ Contradiction Matrix` (e1) to
 * `Genrich Altshuller` (e2) with the relation `developed by`, which gives the
 * suite a deterministic one-hop path without creating data first.
 */
test.describe('Graph queries', () => {
  test('finds a path, filters the canvas, and restores a saved view after reload', async ({
    page,
  }) => {
    await page.goto('/')
    await navClick(page, /graph/i)

    await page.getByRole('button', { name: /^queries$/i }).click()
    await expect(page.getByRole('heading', { name: /graph queries/i })).toBeVisible()

    // --- Shortest path -------------------------------------------------------
    await page.getByLabel('From', { exact: true }).selectOption({ label: 'TRIZ Contradiction Matrix' })
    await page.getByLabel('To', { exact: true }).selectOption({ label: 'Genrich Altshuller' })
    await page.getByRole('button', { name: /find path/i }).click()

    await expect(page.getByText(/1 hop\(s\) in the shortest path/i)).toBeVisible()
    await expect(page.getByText('1. developed by')).toBeVisible()
    await expect(page.getByText(/TRIZ Contradiction Matrix → Genrich Altshuller/)).toBeVisible()
    // The highlight is additive: the result is also a list, and both endpoints
    // announce themselves as on the path for screen-reader users. Target the
    // 'To' endpoint: its label renders untruncated, so the locator is stable
    // regardless of the graph's label-truncation length (WCAG 2.5.3 fix).
    await expect(
      page.getByRole('button', { name: /Genrich Altshuller.*on path/ }),
    ).toBeVisible()

    // --- Filter --------------------------------------------------------------
    await page.getByRole('checkbox', { name: 'Person' }).check()
    // Only the single seeded person survives a Person-only filter.
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 1 entities and 0 connections/ }),
    ).toBeVisible()

    // --- Saved view + reload -------------------------------------------------
    await page.getByLabel(/view name/i).fill('People only')
    await page.getByRole('button', { name: /save view/i }).click()
    await expect(page.getByText('People only')).toBeVisible()

    await page.reload()
    await navClick(page, /graph/i)
    await page.getByRole('button', { name: /^queries$/i }).click()
    await expect(page.getByText('People only')).toBeVisible()

    // Filters are view state, not corpus data: a reload starts unfiltered, so
    // Apply is what has to bring the narrowed canvas back.
    await expect(page.getByRole('img', { name: /Knowledge graph with 8 entities/ })).toBeVisible()

    await page.getByRole('button', { name: /^apply$/i }).click()
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 1 entities and 0 connections/ }),
    ).toBeVisible()
  })

  test('verified-only toggle narrows the canvas and composes with the type filter', async ({
    page,
  }) => {
    await page.goto('/')
    await navClick(page, /graph/i)
    const toggle = page.getByRole('button', { name: /verified only/i })

    // The seed corpus carries verified claims on e1, e2, and e5; the toggle
    // keeps those three and the single e1↔e2 connection pair between them.
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 3 entities and 2 connections/ }),
    ).toBeVisible()

    // Composition: the only seeded note (e6) has no verified claim, so the
    // verified-only toggle on top of a Note type filter empties the canvas
    // instead of showing the note alone.
    await page.getByRole('button', { name: /^queries$/i }).click()
    await page.getByRole('checkbox', { name: 'Note' }).check()
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 0 entities and 0 connections/ }),
    ).toBeVisible()

    await page.getByRole('checkbox', { name: 'Note' }).uncheck()
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 3 entities and 2 connections/ }),
    ).toBeVisible()

    // Switching the toggle off restores the full seeded graph.
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(
      page.getByRole('img', { name: /Knowledge graph with 8 entities and 12 connections/ }),
    ).toBeVisible()

    // The toolbar button is keyboard operable: Enter alone flips it back on.
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })
})
