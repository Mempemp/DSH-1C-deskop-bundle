#!/usr/bin/env node
// Пресет вкладки Display для `dsh-cost-meter`.
//
// Плагин не принимает начальный конфиг ни из cordis-строки, ни из отдельного файла:
// он сам создаёт его при первом запуске в `$DSH_HOME/storages/cost-meter/ledger.json`.
// Патч делает две вещи:
//
// 1. Новый профиль: `config ?? defaultConfig()` в `Ledger.load()` заменяется на
//    `presetConfig()` — первый запуск сразу получает наш вид.
// 2. Существующий профиль: в список `CONFIG_MIGRATIONS` плагина добавляется
//    одноразовая миграция `dsh-1c-preset-v1`. Она применяет пресет только к тем
//    полям Display, которые всё ещё равны дефолту плагина; настроенное пользователем
//    не трогает. Плагин сам хранит список применённых миграций в ledger, поэтому
//    повторно миграция не срабатывает.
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
const MARK = '/* dsh-1c-bundle: пресет Display при первой установке и одноразовая миграция */'

/** Идентификатор миграции: попадает в ledger.migrations и блокирует повторный накат. */
const MIGRATION_ID = 'dsh-1c-preset-v1'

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

/** Пути всех листовых полей пресета: по ним миграция сравнивает и пишет значения. */
function leafPaths(value, prefix = '') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => leafPaths(child, prefix === '' ? key : `${prefix}.${key}`))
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
  if (!source.includes('const CONFIG_MIGRATIONS = [')) {
    throw new Error('preset: в lib/store.js нет CONFIG_MIGRATIONS — миграцию некуда добавить')
  }
  source = source.replace(ANCHOR, 'new Ledger(config ?? presetConfig(),')

  const presetLiteral = JSON.stringify(PRESET, null, 2)
    .split('\n')
    .map((line, index) => (index === 0 ? line : '  ' + line))
    .join('\n')
  const pathsLiteral = JSON.stringify(leafPaths(PRESET))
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
    `}\n` +
    `\n` +
    `const DSH_1C_PRESET_PATHS = ${pathsLiteral}\n` +
    `function dsh1cReadPath(target, path) {\n` +
    `  let node = target\n` +
    `  for (const key of path.split('.')) {\n` +
    `    if (node === null || typeof node !== 'object') return undefined\n` +
    `    node = node[key]\n` +
    `  }\n` +
    `  return node\n` +
    `}\n` +
    `function dsh1cWritePath(target, path, value) {\n` +
    `  const keys = path.split('.')\n` +
    `  let node = target\n` +
    `  for (const key of keys.slice(0, -1)) {\n` +
    `    if (node[key] === null || typeof node[key] !== 'object' || Array.isArray(node[key])) node[key] = {}\n` +
    `    node = node[key]\n` +
    `  }\n` +
    `  node[keys[keys.length - 1]] = value\n` +
    `}\n` +
    `// Одноразовый накат пресета на существующий ledger: только поля, равные дефолту.\n` +
    `CONFIG_MIGRATIONS.push({\n` +
    `  id: ${JSON.stringify(MIGRATION_ID)},\n` +
    `  apply(cfg) {\n` +
    `    if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) return\n` +
    `    const base = defaultConfig()\n` +
    `    const preset = presetConfig()\n` +
    `    for (const path of DSH_1C_PRESET_PATHS) {\n` +
    `      const baseline = dsh1cReadPath(base, path)\n` +
    `      const current = dsh1cReadPath(cfg, path)\n` +
    `      const normalized = current === undefined ? baseline : current\n` +
    `      if (JSON.stringify(normalized) !== JSON.stringify(baseline)) continue\n` +
    `      dsh1cWritePath(cfg, path, dsh1cReadPath(preset, path))\n` +
    `    }\n` +
    `  }\n` +
    `})\n`

  writeFileSync(storePath, source)
  const check = readFileSync(storePath, 'utf8')
  if (
    !check.includes('config ?? presetConfig()')
    || !check.includes('export function presetConfig()')
    || !check.includes(`id: ${JSON.stringify(MIGRATION_ID)}`)
  ) {
    throw new Error('preset: правка не сохранилась')
  }
  log(`preset: включён (${leafPaths(PRESET).length} полей Display, миграция ${MIGRATION_ID})`)
  return { note: `Display: ${leafPaths(PRESET).join(', ')}` }
}
