import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { apply } from '../packages/dsh-cost-meter-preset/apply.mjs'

/** Minimal store shaped like upstream lib/store.js: anchor, migrations, defaults, Ledger.load. */
const FAKE_STORE = `
export const CONFIG_MIGRATIONS = []
export function defaultConfig() {
  return {
    position: 'dock',
    currency: 'CNY',
    symbol: '¥',
    exchangeRate: 7.2,
    hideBudget: false,
    hideSessionCostDock: false,
    hideTurnCost: false,
    sidebarOrder: [],
    sidebarStyle: 'standard',
    peakStyle: 'compact',
    peakAlertEnabled: true,
    goQuota: { display: 'both' },
    barDirections: { go: 'used', plan: 'used' },
    codingPlans: { kimi: { display: 'settings', enabled: false } }
  }
}
export class Ledger {
  constructor(config) { this.config = config }
  static load(config) { return new Ledger(config ?? defaultConfig(),) }
}
`

async function fixture(): Promise<{ root: string; store: string }> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-cost-preset-'))
  mkdirSync(join(root, 'lib'), { recursive: true })
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'dsh-cost-meter', version: '1.9.120', type: 'module' })}\n`)
  writeFileSync(join(root, 'lib', 'store.js'), FAKE_STORE)
  return { root, store: join(root, 'lib', 'store.js') }
}

describe('cost-meter preset transform', () => {
  it('switches a fresh profile to the preset and is idempotent', async () => {
    const { root } = await fixture()
    const logs: string[] = []
    const first = await apply({ root, log: message => logs.push(message) })
    expect(first.note).toContain('position')
    const second = await apply({ root, log: message => logs.push(message) })
    expect(second.note).toBe('already applied')

    const mod = await import(`${pathToFileURL(join(root, 'lib', 'store.js')).href}?fresh`)
    expect(mod.Ledger.load(undefined).config).toMatchObject({ position: 'off', hideBudget: true, currency: 'USD', sidebarOrder: ['today', 'balance', 'peak'] })
    expect(mod.Ledger.load(undefined).config.codingPlans.kimi).toMatchObject({ display: 'both', enabled: false })
  })

  it('migrates an existing ledger once, only over fields still at the plugin defaults', async () => {
    const { root } = await fixture()
    await apply({ root, log: () => {} })
    const mod = await import(`${pathToFileURL(join(root, 'lib', 'store.js')).href}?migrate`)
    const migration = mod.CONFIG_MIGRATIONS.find((entry: { id: string }) => entry.id === 'dsh-1c-preset-v1')
    expect(migration).toBeDefined()

    const untouched = mod.defaultConfig()
    migration.apply(untouched)
    expect(untouched).toMatchObject({ position: 'off', hideBudget: true, hideTurnCost: true, currency: 'USD', sidebarStyle: 'icons' })
    expect(untouched.goQuota.display).toBe('sidebar')
    expect(untouched.barDirections).toMatchObject({ go: 'remaining', plan: 'used' })
    expect(untouched.codingPlans.kimi).toMatchObject({ display: 'both', enabled: false })

    const customized = { ...mod.defaultConfig(), currency: 'RUB', sidebarOrder: ['balance', 'today'], hideTurnCost: true }
    migration.apply(customized)
    expect(customized.currency).toBe('RUB')
    expect(customized.sidebarOrder).toEqual(['balance', 'today'])
    expect(customized.hideTurnCost).toBe(true)
    // Fields left at the default still take the preset.
    expect(customized.position).toBe('off')
    expect(customized.sidebarStyle).toBe('icons')
  })

  it('refuses a package whose anchor or version does not match', async () => {
    const { root, store } = await fixture()
    writeFileSync(store, FAKE_STORE.replace('new Ledger(config ?? defaultConfig(),', 'new Ledger(notTheAnchor,'))
    await expect(apply({ root, log: () => {} })).rejects.toThrow(/якорь/)
    writeFileSync(store, FAKE_STORE)
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
    expect(existsSync(store)).toBe(true)
    manifest.version = '1.9.121'
    writeFileSync(join(root, 'package.json'), `${JSON.stringify(manifest)}\n`)
    await expect(apply({ root, log: () => {} })).rejects.toThrow(/1\.9\.121/)
  })
})
