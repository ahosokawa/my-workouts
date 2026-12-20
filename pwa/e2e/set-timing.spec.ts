import { test, expect } from '@playwright/test'
import { loadFixtureOnce } from './helpers'

test.use({ viewport: { width: 375, height: 812 } })

test('tracks automatic intervals and optional measured rest across reloads and out-of-order sets', async ({ page, context }) => {
  await loadFixtureOnce(page, 'mid-cycle-bbb.json', '/')
  const base = Date.parse('2026-12-20T20:00:00Z')
  const at = (sec: number) => new Date(base + sec * 1000)
  const time = (sec: number) => page.clock.setFixedTime(at(sec))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const incomplete = () => button('Mark complete')

  await time(0)
  await button('Start Workout').click()
  await time(10)
  await incomplete().first().click() // No start; still captures a completion.
  await time(70)
  await page.reload()
  await expect(page.getByText('Rest: 1:00', { exact: true })).toBeVisible()
  await time(100)
  await button('Start next set').click() // Third warm-up; skip the second.
  await expect(button('End set')).toHaveCount(0)
  await expect(button('Start set')).toHaveCount(0)
  await time(120)
  await page.reload()
  await expect(page.getByText('Set: 0:20', { exact: true })).toBeVisible()
  await time(155)
  await incomplete().nth(1).click() // Complete directly, including result entry.
  await expect(page.getByText('Rest: 0:00', { exact: true })).toBeVisible()
  await time(255)
  // No start tap this time: still records the completion interval.
  await time(280)
  await incomplete().nth(1).click()
  await time(300)
  await context.setOffline(true)
  await button('Finish Workout').click()
  await button('Finish early').click()
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('my-workouts-storage')!).state)
  const saved = state.sessions.at(-1)
  const rows = state.setLogs.filter((l: { sessionId: string }) => l.sessionId === saved.id)
  expect(rows[0]).toMatchObject({ setCompletedAt: at(10).toISOString(), setSequence: 1 })
  expect(rows[0].setStartedAt).toBeUndefined()
  expect(rows[1].setCompletedAt).toBeUndefined()
  expect(rows[1].actualRestBeforeSec).toBeUndefined()
  expect(rows[2]).toMatchObject({ setStartedAt: at(100).toISOString(), setCompletedAt: at(155).toISOString(),
    actualRestBeforeSec: 90, actualSetDurationSec: 55, setToSetIntervalSec: 145, setSequence: 2,
    restBeforeType: 'same_exercise', restBeforeWasWarmup: true })
  expect(rows[3]).toMatchObject({ setCompletedAt: at(280).toISOString(),
    setToSetIntervalSec: 125, setSequence: 3,
    restBeforeType: 'same_exercise', restBeforeWasWarmup: true })
  expect(rows[3].setStartedAt).toBeUndefined()
  expect(rows[3].actualRestBeforeSec).toBeUndefined()
  expect(rows[3].actualSetDurationSec).toBeUndefined()
  expect(state.activeWorkout.setTiming.completed).toEqual({})
  await context.setOffline(false)
  await page.reload()
  const reloaded = await page.evaluate(() => JSON.parse(localStorage.getItem('my-workouts-storage')!).state)
  expect(reloaded.setLogs).toEqual(state.setLogs)
})
