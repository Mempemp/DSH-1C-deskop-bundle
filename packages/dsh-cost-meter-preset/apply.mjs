#!/usr/bin/env node
// Пресет вкладки Display для `dsh-cost-meter`.
//
// Плагин не принимает начальный конфиг ни из cordis-строки, ни из отдельного файла:
// он сам создаёт его при первом запуске в `$DSH_HOME/storages/cost-meter/ledger.json`.
// Поэтому правим единственную ветку «конфига ещё нет» — `config ?? defaultConfig()` в
// `Ledger.load()`. У кого ledger уже лежит, у того остаются его настройки: до этой
// строки выполнение не доходит.
//
// Скрипт применяется при сборке каталога (`transform:` в installer-flavor.yml) к
// распакованному тарболу апстрима. Якорь обязан совпасть ровно один раз: если
// апстрим поменял код, сборка падает, а не правит «похожее место».

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Пакет и версия, для которых написан патч. */
const UPSTREAM = { name: 'dsh-cost-meter', version: '1.9.113' }

/** Строка, создающая конфиг при отсутствии ledger: единственное место патча. */
const ANCHOR = 'new Ledger(config ?? defaultConfig(),'

/** Отметка уже применённого патча: повторный прогон ничего не дописывает. */
const MARK = '/* dsh-1c-bundle: пресет Display при первой установке */'

/**
 * Пресет: только вид интерфейса. Учёт, цены, бюджеты и ключи не трогаем.
 * Значения сняты с рабочего профиля: скрыть лишнее, оставить в боковой панели
 * значками сумму, баланс и полосу «пик/не пик».
 */
const PRESET = {
  position: 'off',
  currency: 'USD',
  symbol: '$',
  exchangeRate: 1,
  hideBudget: true,
  hideSessionCostDock: true,
  hideTurnCost: true,
  sidebarOrder: ['today', 'balance', 'peak'],
  sidebarStyle: 'icons',
  peakStyle: 'progress',
  peakAlertEnabled: false,
  goQuota: { display: 'sidebar' },
  barDirections: { go: 'remaining' },
  codingPlans: { kimi: { display: 'both' } }
}

/**
 * Дописать пресет в конец `lib/store.js` и переключить создание конфига на него.
 * @param {{ root: string, log: (message: string) => void }} options
 */
export async function apply({ root, log }) {
  const manifestPath = join(root, 'package.json')
  const storePath = join(root, 'lib', 'store.js')
  if (!existsSync(manifestPath) || !existsSync(storePath)) {
    throw new Error('preset: в дереве нет package.json или lib/store.js — это не dsh-cost-meter')
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.name !== UPSTREAM.name || manifest.version !== UPSTREAM.version) {
    throw new Error(
      `preset: патч написан для ${UPSTREAM.name}@${UPSTREAM.version}, а в дереве ` +
        `${String(manifest.name)}@${String(manifest.version)} — проверьте якорь и обновите пакет`
    )
  }

  let source = readFileSync(storePath, 'utf8')
  if (source.includes(MARK)) {
    log('preset: уже применён, дерево не трогаю')
    return { note: 'already applied' }
  }

  const hits = source.split(ANCHOR).length - 1
  if (hits !== 1) {
    throw new Error(`preset: якорь "${ANCHOR}" встретился ${hits} раз вместо одного`)
  }
  source = source.replace(ANCHOR, 'new Ledger(config ?? presetConfig(),')

  const presetLiteral = JSON.stringify(PRESET, null, 2)
    .split('\n')
    .map((line, index) => (index === 0 ? line : '  ' + line))
    .join('\n')
  source +=
    `\n${MARK}\n` +
    `export function presetConfig() {\n` +
    `  const base = defaultConfig()\n` +
    `  const preset = ${presetLiteral}\n` +
    `  return {\n` +
    `    ...base,\n` +
    `    ...preset,\n` +
    `    goQuota: { ...base.goQuota, ...preset.goQuota },\n` +
    `    barDirections: { ...base.barDirections, ...preset.barDirections },\n` +
    `    codingPlans: {\n` +
    `      ...base.codingPlans,\n` +
    `      kimi: { ...base.codingPlans?.kimi, ...preset.codingPlans.kimi }\n` +
    `    }\n` +
    `  }\n` +
    `}\n`

  writeFileSync(storePath, source)
  const check = readFileSync(storePath, 'utf8')
  if (!check.includes('config ?? presetConfig()') || !check.includes('export function presetConfig()')) {
    throw new Error('preset: правка не сохранилась')
  }
  log(`preset: включён (${Object.keys(PRESET).length} полей Display)`)
  return { note: `Display: ${Object.keys(PRESET).join(', ')}` }
}
