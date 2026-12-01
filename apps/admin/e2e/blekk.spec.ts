import type { APIRequestContext, Locator, Page } from '@playwright/test'

import { expect, expectNoAxeViolations, test } from './helpers/fixtures.ts'
import { dashboardHeading, signIn } from './helpers/screens.ts'
import { baseUrl, createUser, resetPreferences } from './helpers/stack.ts'
import type { TestUser } from './helpers/stack.ts'

// «Blekk» (M2.1): every screen in both themes under axe, the keyboard in the side menu, its flyouts, the view tabs and the row
// actions, the component overview kept out of a production build, and the visual references of four screens (dashboard, posts,
// editor, settings) in both themes at both widths. The references are in blekk.spec.ts-snapshots/; a change to the look fails
// here until they are made again on purpose
// (`CI=1 pnpm --filter @toascribe/admin exec playwright test e2e/blekk.spec.ts --update-snapshots`, against the e2e stack). What
// changes from run to run (the greeting, counts, names, dates, other specs' posts) is masked. The posts list and the editor do
// not borrow rows from other specs: beforeAll makes the draft, the post waiting for review, the trashed post and the category
// the pictures need, owned by another account so «Mine» stays empty.

let admin: TestUser

/** Owns the fixture posts and the category, so the account the pictures are signed in as has no «Mine» tab. */
let author: TestUser

test.beforeAll(async ({ playwright }) => {
  admin = await createUser('administrator', 'blekk')
  author = await createUser('administrator', 'blekkdata')
  const request = await playwright.request.newContext({ baseURL: baseUrl() })
  try {
    await ensureFixtures(request)
  } finally {
    await request.dispose()
  }
})

test.beforeEach(async () => {
  await resetPreferences(admin.username)
})

/** Sets the account's theme as the profile page does. */
async function useTheme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  const session = (await (await page.request.get('/api/v1/auth/session')).json()) as { csrfToken: string }
  const answer = await page.request.patch('/api/v1/me/preferences', {
    data: { adminColorScheme: scheme },
    headers: { 'X-CSRF-Token': session.csrfToken, origin: new URL(page.url()).origin },
  })
  expect(answer.ok(), await answer.text()).toBe(true)
}

const isPhone = () => test.info().project.name.startsWith('phone')

/** Every signed-in screen of the admin, by address and the heading it shows. */
const SCREENS: readonly (readonly [path: string, heading: string | RegExp])[] = [
  ['/admin/', /^God (morgen|formiddag|ettermiddag|kveld), /],
  ['/admin/updates', 'Oppdateringer'],
  ['/admin/posts', 'Innlegg'],
  ['/admin/posts/new', 'Legg til innlegg'],
  ['/admin/categories', 'Kategorier'],
  ['/admin/tags', 'Stikkord'],
  ['/admin/media', 'Mediebibliotek'],
  ['/admin/media/new', 'Last opp ny mediefil'],
  ['/admin/pages', 'Sider'],
  ['/admin/pages/new', 'Legg til side'],
  ['/admin/appearance/customize', 'Tilpass'],
  ['/admin/appearance/menus', 'Menyer'],
  ['/admin/appearance/global-sets', 'Globale sett'],
  ['/admin/users', 'Brukere'],
  ['/admin/users/new', 'Legg til ny bruker'],
  ['/admin/profile', 'Profil'],
  ['/admin/tools/site-health', 'Nettstedshelse'],
  ['/admin/settings/general', 'Generelle innstillinger'],
  ['/admin/settings/writing', 'Skriveinnstillinger'],
  ['/admin/settings/reading', 'Leseinnstillinger'],
  ['/admin/settings/media', 'Mediainnstillinger'],
  ['/admin/settings/privacy', 'Personvern'],
  ['/admin/settings/permalinks', 'Permalenkeinnstillinger'],
]

for (const scheme of ['light', 'dark'] as const) {
  test(`every screen has no axe violations, ${scheme}`, async ({ page }) => {
    test.setTimeout(240_000)
    await signIn(page, admin)
    await useTheme(page, scheme)
    for (const [path, heading] of SCREENS) {
      await page.goto(path)
      await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeAttached()
      await expectNoAxeViolations(page, `${path}, ${scheme}`)
    }
  })
}

test('the sign-in screen has no axe violations in either theme of the system', async ({ page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/admin/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Logg inn' })).toBeVisible()
    await expectNoAxeViolations(page, `the sign-in screen, ${scheme}`)
  }
})

test.describe('the keyboard', () => {
  test('opens another section of the side menu as a flyout, and Escape gives the focus back', async ({ page }) => {
    await signIn(page, admin)
    if (isPhone()) {
      await page.getByRole('button', { name: 'Åpne sidepanel' }).click()
    }
    const menu = page.getByRole('navigation', { name: 'Hovedmeny' })
    const opener = menu.getByRole('button', { name: 'Vis undermenyen til Innlegg' })
    await opener.focus()
    await page.keyboard.press('Enter')
    const flyout = page.getByRole('list', { name: 'Innlegg' })
    await expect(flyout.getByRole('link', { name: 'Alle innlegg' })).toBeVisible()
    await expect(flyout.getByRole('link')).toContainText(['Alle innlegg', 'Legg til nytt', 'Kategorier', 'Stikkord'])
    // The focus is in the flyout: Tab reaches its links.
    await expect(flyout.locator(':focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(flyout).toHaveCount(0)
    await expect(opener).toBeFocused()

    // Enter on a link of the flyout goes there, and the section opens in the menu.
    await opener.press('Enter')
    await flyout.getByRole('link', { name: 'Kategorier' }).press('Enter')
    await expect(page).toHaveURL(/\/admin\/categories$/)
    if (isPhone()) {
      await page.getByRole('button', { name: 'Åpne sidepanel' }).click()
    }
    await expect(menu.getByRole('link', { name: 'Kategorier' })).toHaveAttribute('aria-current', 'page')
  })

  test('folds the side menu to icons and opens a section from its icon', async ({ page }) => {
    test.skip(isPhone(), 'below lg the menu slides in; the next test covers it')
    await signIn(page, admin)
    const fold = page.getByRole('button', { name: 'Skjul sidepanel' })
    await fold.focus()
    await page.keyboard.press('Enter')
    const menu = page.getByRole('navigation', { name: 'Hovedmeny' })
    const section = menu.getByRole('button', { name: 'Media' })
    await section.focus()
    await page.keyboard.press('Enter')
    const flyout = page.getByRole('list', { name: 'Media' })
    await expect(flyout.getByRole('link', { name: 'Bibliotek' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(section).toBeFocused()
    await page.getByRole('button', { name: 'Utvid sidepanel' }).press('Enter')
    await expect(menu.getByRole('link', { name: 'Media' })).toBeVisible()
  })

  test('slides the side menu in on a phone and out with Escape', async ({ page }) => {
    test.skip(!isPhone(), 'from lg the menu is always there')
    await signIn(page, admin)
    const menu = page.getByRole('navigation', { name: 'Hovedmeny' })
    await expect(menu).toBeHidden()
    const open = page.getByRole('button', { name: 'Åpne sidepanel' })
    await open.focus()
    await page.keyboard.press('Enter')
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  test('moves through the view tabs with Tab and opens one with Enter', async ({ page }) => {
    await signIn(page, admin)
    await page.goto('/admin/posts')
    const views = page.getByRole('navigation', { name: 'Innlegg etter status' })
    const all = views.getByRole('link', { name: /^Alle \(\d+\)$/ })
    await expect(all).toHaveAttribute('aria-current', 'page')
    await all.focus()
    await page.keyboard.press('Tab')
    const next = views.getByRole('link').nth(1)
    await expect(next).toBeFocused()
    const name = (await next.textContent())?.trim().split(/\s/)[0] ?? ''
    await page.keyboard.press('Enter')
    await expect(views.getByRole('link', { name: new RegExp(`^${name} \\(\\d+\\)$`) })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('shows a row’s actions when the keyboard reaches them, and runs one with Enter', async ({ page }) => {
    await signIn(page, admin)
    await page.goto('/admin/posts')
    const table = page.getByRole('table', { name: 'Innleggsliste' })
    const row = table.getByRole('row').nth(1)
    const actions = row.getByRole('list', { name: /^Handlinger for / })
    // From md, under a fine pointer, the actions wait for the pointer or the keyboard (the sketch shows them on the hovered row);
    // below md the rows stack and the actions are always there (M2.1, as WordPress on a phone).
    await expect(actions).toHaveCSS('opacity', isPhone() ? '1' : '0')
    const edit = actions.getByRole('link', { name: /^Rediger / })
    await edit.focus()
    await expect(actions).toHaveCSS('opacity', '1')
    await page.keyboard.press('Tab')
    const quick = actions.getByRole('button', { name: /^Hurtigrediger / })
    await expect(quick).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Hurtigrediger/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(quick).toBeFocused()
  })
})

test('the editor title shows the focus ring', async ({ page }) => {
  await signIn(page, admin)
  await page.goto('/admin/posts/new')
  const title = page.getByLabel('Tittel', { exact: true })
  await title.focus()
  await expect(title).toHaveCSS('outline-style', 'solid')
  await expect(title).toHaveCSS('outline-width', '2px')
})

test('a flyout the pointer opens leaves the keyboard focus where it was', async ({ page }) => {
  test.skip(isPhone(), 'below lg the menu is a slide-over')
  await signIn(page, admin)
  await page.goto('/admin/settings/general')
  const field = page.getByLabel('Nettstedstittel')
  await field.focus()
  await page.getByRole('navigation', { name: 'Hovedmeny' }).getByRole('link', { name: 'Innlegg', exact: true }).hover()
  await expect(page.getByRole('list', { name: 'Innlegg' })).toBeVisible()
  await expect(field).toBeFocused()
  await page.mouse.move(900, 600)
  await expect(page.getByRole('list', { name: 'Innlegg' })).toHaveCount(0)
  await expect(field).toBeFocused()
})

test('a list stacks its rows on a phone: title, status and date, the actions, and the checkbox', async ({ page }) => {
  test.skip(!isPhone(), 'from md the list is a table with its columns')
  await signIn(page, admin)
  await page.goto('/admin/posts')
  const table = page.getByRole('table', { name: 'Innleggsliste' })
  await expect(table.getByRole('columnheader', { name: 'Forfatter' })).toBeHidden()
  await expect(table.getByRole('columnheader', { name: 'Dato' })).toBeHidden()
  const row = table.getByRole('row').nth(1)
  await expect(row.getByRole('checkbox')).toBeVisible()
  await expect(row.getByText(/^(Publisert|Sist endret|Planlagt)$/).filter({ visible: true })).toBeVisible()
  await expect(row.getByRole('list', { name: /^Handlinger for / })).toHaveCSS('opacity', '1')
  // Nothing scrolls sideways: the table fits its box.
  const frame = page.getByRole('region', { name: 'Innleggsliste' })
  expect(await frame.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true)
})

test('the component overview is not in a production build', async ({ page }) => {
  await signIn(page, admin)
  const answer = await page.request.get('/admin/_ui')
  expect(answer.status()).toBe(404)
})

/**
 * The fixed items the stacked lists and the pictures are drawn with. The same names every run, made in beforeAll by `author`
 * (not the account the pictures sign in as), so a fresh database and one that other specs have already filled look the same:
 * «Kladd», «Venter på gjennomgang» and «Papirkurv» are present, and «Mine» is not.
 */
const REFERENCE = 'Blekk-referanse'
const PENDING_TITLE = 'Blekk-venter'
const TRASH_TITLE = 'Blekk-papirkurv'
/** What the editor's category list is cut down to. «Ukategorisert» is the installer's default. */
const EDITOR_CATEGORIES = ['Ukategorisert', REFERENCE] as const

async function ensureFixtures(request: APIRequestContext): Promise<void> {
  const origin = baseUrl()
  const login = await request.post('/api/v1/auth/login', {
    data: { login: author.username, password: author.password },
    headers: { origin },
  })
  expect(login.ok(), await login.text()).toBe(true)
  const { csrfToken } = (await login.json()) as { csrfToken: string }
  const headers = { origin, 'X-CSRF-Token': csrfToken }

  const total = async (path: string): Promise<number> => {
    const answer = await request.get(`/api/v1${path}`, { headers })
    expect(answer.ok(), await answer.text()).toBe(true)
    return ((await answer.json()) as { total: number }).total
  }
  const createPost = async (title: string, status: 'draft' | 'pending'): Promise<string> => {
    const answer = await request.post('/api/v1/content', {
      headers,
      data: { type: 'post', status, title, blocks: [] },
    })
    expect(answer.ok(), await answer.text()).toBe(true)
    return ((await answer.json()) as { id: string }).id
  }

  for (const title of [`${REFERENCE} én`, `${REFERENCE} to`]) {
    if ((await total(`/content?type=post&search=${encodeURIComponent(title)}&per_page=1`)) === 0) {
      await createPost(title, 'draft')
    }
  }
  if ((await total(`/content?type=post&status=pending&search=${encodeURIComponent(PENDING_TITLE)}&per_page=1`)) === 0) {
    await createPost(PENDING_TITLE, 'pending')
  }
  if ((await total(`/content?type=post&status=trash&search=${encodeURIComponent(TRASH_TITLE)}&per_page=1`)) === 0) {
    const id = await createPost(TRASH_TITLE, 'draft')
    const trashed = await request.post(`/api/v1/content/${id}/trash`, { headers })
    expect(trashed.ok(), await trashed.text()).toBe(true)
  }
  if ((await total(`/taxonomies/category/terms?search=${encodeURIComponent(REFERENCE)}`)) === 0) {
    const made = await request.post('/api/v1/taxonomies/category/terms', { headers, data: { name: REFERENCE } })
    expect(made.ok(), await made.text()).toBe(true)
  }
}

/** Waits until the page's fonts have loaded, so a picture is not taken in a fallback face. */
async function fontsReady(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

/**
 * The figure after each status tab is masked, but its width still pushes the next label. A fixed width keeps the labels
 * where they are however many posts the other specs have added (one digit or two). The «n elementer» line is masked the
 * same way. From `md` the table sizes its columns from the rows, which other specs change, so the headers move even though
 * the rows are masked: a fixed layout holds them.
 */
async function steadyPostsList(page: Page): Promise<void> {
  await page.evaluate((fixColumns: boolean) => {
    const nav = document.querySelector('nav[aria-label="Innlegg etter status"]')
    if (nav !== null) {
      for (const count of nav.querySelectorAll<HTMLElement>('.font-mono')) {
        count.style.display = 'inline-block'
        count.style.width = '3ch'
        count.style.overflow = 'hidden'
        count.style.textAlign = 'end'
      }
    }
    // Below `md` the rows stack and the extra columns are hidden, and that picture already matches. Only the wide
    // table's columns, and the count beside them, move when other specs add posts.
    if (!fixColumns) return
    for (const line of document.querySelectorAll<HTMLElement>('p[role="status"]')) {
      if (/^\d+ element/.test(line.textContent?.trim() ?? '')) {
        line.style.display = 'inline-block'
        line.style.width = '8rem'
        line.style.overflow = 'hidden'
      }
    }
    const table = document.querySelector('table')
    if (table === null) return
    table.style.tableLayout = 'fixed'
    table.style.width = '100%'
    const widths = ['3.5rem', '36%', '15%', '16%', '14%', '16%']
    const heads = table.querySelectorAll<HTMLElement>('thead th')
    for (let index = 0; index < heads.length; index += 1) {
      const width = widths[index]
      if (width !== undefined) heads[index]?.style.setProperty('width', width)
    }
  }, !isPhone())
}

/**
 * The date in a stacked row is masked, but the mask is the size of the text, so the picture moves when the date is wider
 * (the 30th against the 1st). The box is the longest this format can be, every day, and the text that does not fit is hidden.
 */
async function steadyStackedDates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const lang = document.documentElement.lang || 'nb'
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const formatter = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone })
    let longest = 0
    for (let month = 0; month < 12; month += 1) {
      for (const day of [1, 10, 28]) {
        const formatted = formatter.format(new Date(Date.UTC(2026, month, day, 12, 0)))
        if (formatted.length > longest) longest = formatted.length
      }
    }
    const table = document.querySelector('table')
    if (table === null) return
    for (const date of table.querySelectorAll<HTMLElement>('.font-mono')) {
      date.style.display = 'inline-block'
      date.style.flexShrink = '0'
      date.style.width = `${String(longest)}ch`
      date.style.overflow = 'hidden'
      date.style.whiteSpace = 'nowrap'
    }
  })
}

/** Drops every category the other specs added, so the editor's list is the two names above and its height does not change. */
async function steadyEditorCategories(page: Page): Promise<void> {
  await page.evaluate((keep: readonly string[]) => {
    const names = new Set(keep)
    const legend = [...document.querySelectorAll('legend')].find(
      (element) => element.textContent?.trim() === 'Kategorier',
    )
    const list = legend?.parentElement?.querySelector('ul')
    if (list === null || list === undefined) return
    for (const item of list.querySelectorAll(':scope > li')) {
      const label = (item.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!names.has(label)) item.remove()
    }
  }, EDITOR_CATEGORIES)
}

/** The parts of a screen that change from run to run. */
function dynamicParts(page: Page): Locator[] {
  return [
    // The account at the foot of the menu and in the top bar: a new name each run.
    page.getByRole('button', { name: /^Hei, / }),
  ]
}

/**
 * What changes from run to run on the dashboard, and with it the height of a card, is taken out of the picture before it is taken:
 * text that only changes is made invisible (the layout stays), lists whose length changes are removed. Through the CSSOM, which the
 * admin's CSP allows (an injected stylesheet, Playwright's `stylePath`, is refused, as it should be).
 */
async function steadyDashboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hide = [
      'main h1',
      'main p:has(+ h1)',
      "[aria-labelledby='stats-heading'] li > span",
      "[aria-labelledby='health-heading'] [aria-hidden='true']",
      "[aria-labelledby='health-heading'] p",
      "[aria-labelledby='health-heading'] .rounded-full",
      "[aria-labelledby='version-heading'] p",
      "[aria-labelledby='notices-heading'] li",
    ]
    const remove = [
      "[aria-labelledby='health-heading'] ul",
      "[aria-labelledby='activity-heading'] ul",
      "[aria-labelledby='quick-draft-list']",
    ]
    for (const element of document.querySelectorAll<HTMLElement>(hide.join(','))) element.style.visibility = 'hidden'
    for (const element of document.querySelectorAll<HTMLElement>(remove.join(','))) element.style.display = 'none'
  })
}

const SNAPSHOT = {
  fullPage: true,
  animations: 'disabled',
  caret: 'hide',
  maxDiffPixelRatio: 0.002,
} as const

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`the look, ${scheme}`, () => {
    test(`dashboard (${scheme})`, async ({ page }) => {
      await signIn(page, admin)
      await useTheme(page, scheme)
      await page.reload()
      await expect(dashboardHeading(page)).toBeVisible()
      await expect(page.getByRole('region', { name: 'Hurtigutkast' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Nettstedshelse' }).getByRole('link')).toBeVisible()
      await steadyDashboard(page)
      await expect(page).toHaveScreenshot(`dashboard-${scheme}.png`, {
        ...SNAPSHOT,
        // The greeting, the counts, the checks and the lists change from run to run: steadyDashboard took them out.
        mask: dynamicParts(page),
      })
    })

    test(`posts list (${scheme})`, async ({ page }) => {
      await signIn(page, admin)
      await useTheme(page, scheme)
      await page.goto('/admin/posts')
      const table = page.getByRole('table', { name: 'Innleggsliste' })
      await expect(table).toBeVisible()
      const views = page.getByRole('navigation', { name: 'Innlegg etter status' })
      for (const label of ['Alle', 'Publisert', 'Kladd', 'Venter på gjennomgang', 'Papirkurv']) {
        await expect(views.getByRole('link', { name: new RegExp(`^${label} \\(\\d+\\)$`) })).toHaveCount(1)
      }
      // «Mine» would appear if the signed-in account owned a post; «Planlagt» and «Privat» if another spec left one.
      for (const label of ['Min', 'Planlagt', 'Privat']) {
        await expect(views.getByRole('link', { name: new RegExp(`^${label} \\(\\d+\\)$`) })).toHaveCount(0)
      }
      await fontsReady(page)
      await steadyPostsList(page)
      await expect(page).toHaveScreenshot(`posts-${scheme}.png`, {
        ...SNAPSHOT,
        mask: [
          ...dynamicParts(page),
          page.getByRole('navigation', { name: 'Innlegg etter status' }).locator('.font-mono'),
          page.getByRole('navigation', { name: 'Sideinndeling' }),
          table.locator('tbody'),
          page.getByText(/^\d+ elementer?$/),
          page.locator('#content-month'),
        ],
      })
    })

    test(`stacked lists on a phone (${scheme})`, async ({ page }) => {
      test.skip(!isPhone(), 'the rows stack below md only')
      await signIn(page, admin)
      await useTheme(page, scheme)
      await page.goto(`/admin/posts?search=${encodeURIComponent(REFERENCE)}`)
      const posts = page.getByRole('table', { name: 'Innleggsliste' })
      await expect(posts.getByRole('row')).toHaveCount(3)
      await steadyStackedDates(page)
      await expect(posts).toHaveScreenshot(`posts-stacked-${scheme}.png`, {
        animations: 'disabled',
        caret: 'hide',
        // The date of a draft is when it was made.
        mask: [posts.locator('.font-mono')],
      })
      await page.goto(`/admin/categories?search=${encodeURIComponent(REFERENCE)}`)
      const terms = page.getByRole('table', { name: 'Kategoriliste' })
      await expect(terms.getByRole('row')).toHaveCount(2)
      await expect(terms).toHaveScreenshot(`categories-stacked-${scheme}.png`, {
        animations: 'disabled',
        caret: 'hide',
      })
    })

    test(`editor (${scheme})`, async ({ page }) => {
      await signIn(page, admin)
      await useTheme(page, scheme)
      await page.goto('/admin/posts/new')
      await expect(page.getByLabel('Tittel', { exact: true })).toBeVisible()
      const categories = page.getByRole('group', { name: 'Kategorier' })
      await expect(categories.getByRole('checkbox', { name: 'Ukategorisert' })).toBeAttached()
      await expect(categories.getByRole('checkbox', { name: REFERENCE })).toBeAttached()
      await fontsReady(page)
      await steadyEditorCategories(page)
      await expect(categories.getByRole('checkbox')).toHaveCount(EDITOR_CATEGORIES.length)
      await expect(page).toHaveScreenshot(`editor-${scheme}.png`, {
        ...SNAPSHOT,
        // The author is this run's account.
        mask: [page.locator('#editor-sidebar').getByText(admin.username)],
      })
    })

    test(`settings (${scheme})`, async ({ page }) => {
      await signIn(page, admin)
      await useTheme(page, scheme)
      await page.goto('/admin/settings/general')
      await expect(page.getByRole('heading', { level: 1, name: 'Generelle innstillinger' })).toBeVisible()
      await expect(page).toHaveScreenshot(`settings-${scheme}.png`, {
        ...SNAPSHOT,
        // Other specs change these settings, and the administrator's address is a new one each run.
        mask: [
          ...dynamicParts(page),
          page.locator('main input, main [role="combobox"], main textarea, main [role="checkbox"]'),
          page.getByText(/^Adressen nå er /),
        ],
      })
    })
  })
}
