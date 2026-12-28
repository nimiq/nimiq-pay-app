import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process, { env, exit } from 'node:process'

// BrowserStack custom_id per build. Test builds get their own ids so a local upload cannot
// silently replace a release app.
const CUSTOM_IDS = {
  'com.nimiq.pay': 'NimiqPayAndroidApk',
  'com.nimiq.pay.debug': 'NimiqPayAndroidApkDebug',
}
const UNSIGNED_IOS_CUSTOM_ID = 'NimiqPayiOSUnsigned'

function getArgValue(args, flag, fallback = undefined) {
  const index = args.indexOf(flag)
  if (index === -1) {
    return fallback
  }

  const next = args[index + 1]
  if (!next || next.startsWith('-')) {
    return fallback
  }

  return next
}

function printHelp() {
  console.log(`Usage: node scripts/browserstack-app-upload.js --app <path> [options]

Options:
  --app <path>        .apk, or .ipa from build-test-ios.mjs --device, to upload (required)
  --custom-id <id>    BrowserStack custom_id (default: NimiqPayAndroidApk, NimiqPayAndroidApkDebug
                      for the debug package, or ${UNSIGNED_IOS_CUSTOM_ID} for an .ipa)
  --help              Show this help message
`)
}

const args = process.argv.slice(2)
if (args.includes('--help')) {
  printHelp()
  exit(0)
}

const BS_USERNAME = env.BROWSERSTACK_USERNAME
const BS_ACCESS_KEY = env.BROWSERSTACK_ACCESS_KEY

if (!BS_USERNAME || !BS_ACCESS_KEY) {
  console.error('⛔ BrowserStack credentials not found in environment variables')
  exit(1)
}

const appArg = getArgValue(args, '--app')
if (!appArg) {
  console.error('⛔ Missing app. Pass --app <path>.')
  exit(1)
}

const appPath = path.resolve(process.cwd(), appArg)
if (!fs.existsSync(appPath)) {
  console.error(`⚠️ File not found: ${appPath}`)
  exit(1)
}

function defaultApkCustomId() {
  // AGP writes the metadata next to the APK.
  const metadataPath = path.join(path.dirname(appPath), 'output-metadata.json')
  if (!fs.existsSync(metadataPath)) {
    console.error(`⚠️ APK metadata not found: ${metadataPath}`)
    exit(1)
  }

  const appId = JSON.parse(fs.readFileSync(metadataPath, 'utf8')).applicationId
  if (!CUSTOM_IDS[appId]) {
    console.error(`⚠️ Wrong Android package ID for BrowserStack: ${appId}. Expected one of ${Object.keys(CUSTOM_IDS).join(', ')}`)
    exit(1)
  }

  console.log(`✅ Verified Android package ID: ${appId}`)
  if (appId.endsWith('.debug')) {
    console.log('ℹ️ Debug builds install as com.nimiq.pay.debug, so BrowserStack flows pinning com.nimiq.pay will not match this app.')
  }
  return CUSTOM_IDS[appId]
}

const defaultCustomId = appPath.endsWith('.ipa') ? UNSIGNED_IOS_CUSTOM_ID : defaultApkCustomId()
const customId = getArgValue(args, '--custom-id', defaultCustomId)

console.log('📤 Uploading app to BrowserStack...')

try {
  // No shell: arguments built from env values and CLI flags can't inject commands.
  const curlArgs = ['-K', '-', '-X', 'POST', 'https://api-cloud.browserstack.com/app-automate/upload', '-F', `file=@${appPath}`, '-F', `custom_id=${customId}`]

  console.log(`📦 Uploading ${path.basename(appPath)} as custom_id=${customId}...`)
  const output = execFileSync('curl', curlArgs, { encoding: 'utf8', input: `user = ${JSON.stringify(`${BS_USERNAME}:${BS_ACCESS_KEY}`)}\n` })

  const response = JSON.parse(output)
  if (response.app_url) {
    console.log(`✅ Successfully uploaded ${path.basename(appPath)}`)
    console.log(`🔗 App URL: ${response.app_url}`)
    console.log(`🔗 App ID: ${response.shareable_id}`)

    if (env.GITHUB_OUTPUT) {
      fs.appendFileSync(env.GITHUB_OUTPUT, `app_url=${response.app_url}\n`)
    }
  }
  else {
    console.error(`❌ Failed to upload ${path.basename(appPath)}: ${output}`)
    exit(1)
  }
}
catch (error) {
  console.error(`❌ Error uploading ${path.basename(appPath)} (exit ${error.status ?? 'unknown'})`)
  if (error.stderr) {
    console.error(String(error.stderr).trim())
  }
  exit(1)
}
