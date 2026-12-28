// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import process from 'node:process'
import { afterEach, expect, it } from 'vitest'

let temporaryDirectory

afterEach(() => {
  if (temporaryDirectory)
    rmSync(temporaryDirectory, { recursive: true, force: true })
})

const username = 'user-$(printf changed)'
const accessKey = 'key-`printf changed`-"quoted"\\'

function runUpload(fakeCurl) {
  temporaryDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'browserstack-upload-')))
  const checkout = join(temporaryDirectory, 'checkout $(printf changed) \'quote\'')
  const scripts = join(checkout, 'scripts')
  const builds = join(checkout, 'builds/android')
  const binaries = join(temporaryDirectory, 'bin')
  const captured = join(temporaryDirectory, 'curl.json')
  for (const directory of [scripts, builds, binaries])
    mkdirSync(directory, { recursive: true })

  copyFileSync(new URL('./browserstack-upload.js', import.meta.url), join(scripts, 'browserstack-upload.js'))
  writeFileSync(join(checkout, 'package.json'), JSON.stringify({ type: 'module', version: '1.0.0' }))
  const build = join(builds, 'NimiqPay-1.0.0.aab')
  writeFileSync(build, 'test build')
  writeFileSync(join(binaries, 'curl'), `#!${process.execPath}\n${fakeCurl}`, { mode: 0o755 })

  const result = spawnSync(process.execPath, [join(scripts, 'browserstack-upload.js')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: [binaries, dirname(process.execPath), process.env.PATH].join(delimiter),
      BROWSERSTACK_USERNAME: username,
      BROWSERSTACK_ACCESS_KEY: accessKey,
      TEST_CURL_CAPTURE: captured,
    },
  })

  return { result, build, captured }
}

it('passes shell metacharacters in checkout paths and credentials literally to curl', () => {
  const { result, build, captured } = runUpload(`
const fs = require('node:fs');
fs.writeFileSync(process.env.TEST_CURL_CAPTURE, JSON.stringify({ args: process.argv.slice(2), config: fs.readFileSync(0, 'utf8') }));
process.stdout.write(JSON.stringify({ app_url: 'bs://test' }));
`)

  expect(result.status).toBe(0)
  expect(existsSync(captured)).toBe(true)
  const { args, config } = JSON.parse(readFileSync(captured, 'utf8'))
  expect(config).toBe('user = "user-$(printf changed):key-`printf changed`-\\"quoted\\"\\\\"\n')
  expect(args).toEqual([
    '-K',
    '-',
    '-X',
    'POST',
    'https://api-cloud.browserstack.com/app-automate/upload',
    '-F',
    `file=@${build}`,
    '-F',
    'custom_id=NimiqPayAndroid',
  ])
  expect(result.stdout).toContain('Successfully uploaded NimiqPay-1.0.0.aab')
})

it('does not print credentials when an upload fails', () => {
  const { result } = runUpload('process.exit(7)')

  expect(result.stderr).toContain('Error uploading NimiqPay-1.0.0.aab')
  expect(result.stdout + result.stderr).not.toContain('key-')
})
