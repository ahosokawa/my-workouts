import { test, expect } from '@playwright/test'
import { loadFixture } from './helpers'

test.use({ viewport: { width: 360, height: 640 } })

test('find the last three squat days, return from detail and compare', async ({ page }) => {
  await loadFixture(page, 'multi-cycle-with-prs.json')
  await page.goto('./#/history')
  const lift = page.getByLabel('Lift', { exact: true })
  const cycle = page.getByLabel('Cycle', { exact: true })
  const rows = page.locator('a[href*="history/"]')
  await cycle.selectOption('2')
  await lift.selectOption('2')
  await expect(page.getByText(/No matching workouts/)).toBeVisible()
  await lift.selectOption('1')
  await expect(rows).toHaveCount(3)
  await expect(rows).toContainText(['277.5 lbs · 3 reps','265 lbs · 6 reps','250 lbs · 8 reps'])
  await rows.first().click()
  await page.getByText('← History').click()
  await expect(cycle).toHaveValue('2')
  await expect(lift).toHaveValue('1')
  const boxes = page.getByRole('checkbox')
  await boxes.first().check()
  await boxes.nth(1).check()
  await expect(boxes.last()).toBeDisabled()
  await page.getByText('Compare (2/2)').click()
  await expect(page.getByText('+12.5 lbs · -3 reps')).toBeVisible()
  const scroll = page.locator('.overflow-y-auto').first()
  expect(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.getByText('Clear comparison').click()
  await expect(boxes.first()).not.toBeChecked()
  await page.getByText('Reset', { exact: true }).click()
  await expect(rows).toHaveCount(8)
  await lift.selectOption('1')
  await rows.last().scrollIntoViewIfNeeded()
  const position = await scroll.evaluate(el => el.scrollTop)
  expect(position).toBeGreaterThan(0)
  await rows.last().click()
  await page.goBack()
  await expect(lift).toHaveValue('1')
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(position)
})

test('partial squat day shows skipped and swapped sets in kg', async ({ page }) => {
  await loadFixture(page, 'multi-cycle-with-prs.json')
  await page.goto('./#/history')
  const data = await page.evaluate(() => JSON.parse(localStorage.getItem('my-workouts-storage')!))
  const { state } = data
  state.profile.units = 'kg'
  const [before, after] = state.setLogs.slice(4,6)
  after.isCompleted = false
  after.actualReps = null
  for (const log of [before,after]) {
    state.setLogs.push({ ...log, id: log.id+'extra', isCompleted:true, isAMRAP:false,
      exerciseName: log === before ? 'Squat' : 'Paused squat', setIndex:6, actualReps:null, targetReps:5 })
  }
  const second = await page.context().newPage()
  await second.addInitScript(value => localStorage.setItem('my-workouts-storage', JSON.stringify(value)), data)
  await second.goto('./#/history')
  await second.getByLabel('Lift', {exact:true}).selectOption('1')
  await expect(second.getByText('No top set recorded')).toBeVisible()
  await second.getByRole('checkbox').first().check()
  await second.getByRole('checkbox').nth(1).check()
  await second.getByText('Compare (2/2)').click()
  await expect(second.getByText('Skipped')).toBeVisible()
  await expect(second.getByText('Not recorded')).toHaveCount(2)
  await expect(second.getByText(/125.872 kg · 5 reps/)).toBeVisible()
  expect(await second.locator('.overflow-y-auto').first().evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})
